package _dt_built_in.exposures.identity_provider



_signing_key_compromise_golden_token_golden_saml_def := {
    "name": "Signing-key compromise / golden token / golden SAML",
    "description": "A static, unrotated token/assertion signing key stored on disk (not HSM/KMS-backed) lets an attacker who steals it \u2014 or stands up a rogue federation trust \u2014 forge tokens or SAML assertions for any user with any privilege, bypassing MFA across every federated RP (the SolarWinds/UNC2452 golden-SAML pattern).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "critical",
    "score": 9.8,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1606.002",
            "attributes": {
                "justification": "An adversary may utilize [Private Keys](https://attack.mitre.org/techniques/T1552/004) to compromise an organization's token-signing certificate to create forged SAML tokens. If the adversary has sufficient permissions to establish a new federation trust with their own Active Directory Federation Services (AD FS) server, they may instead generate their own trusted token-signing certificate. For forged non-SAML tokens such as OIDC JWTs, the parent T1606 is the fit."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1484.002",
            "attributes": {
                "justification": "Instead, an adversary can manipulate domain trusts to add their own signing certificate."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1606",
            "attributes": {
                "justification": "Adversaries may forge credential materials that can be used to gain access to web applications or Internet services. Web applications and services (hosted in cloud SaaS environments or on-premise servers) often use session cookies, tokens, or other materials to authenticate and authorize user access. Threat is a compromised/unrotated IdP signing key (or rogue federation trust) letting an attacker forge tokens/SAML assertions for any user (golden SAML/golden token), bypassing MFA across every relying party."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

signing_key_compromise_golden_token_golden_saml[_signing_key_compromise_golden_token_golden_saml_def] if {
    not input.keys_managed_in_hsm_or_kms
}

signing_key_compromise_golden_token_golden_saml[_signing_key_compromise_golden_token_golden_saml_def] if {
    not input.key_rotation_enabled
}

signing_key_compromise_golden_token_golden_saml[_signing_key_compromise_golden_token_golden_saml_def] if {
    not input.signing_key_high_entropy
}

signing_key_compromise_golden_token_golden_saml[_signing_key_compromise_golden_token_golden_saml_def] if {
    not input.signature_algorithm_pinned_server_side
}

signing_key_compromise_golden_token_golden_saml[_signing_key_compromise_golden_token_golden_saml_def] if {
    not input.federation_trust_validated
}

exposures contains _signing_key_compromise_golden_token_golden_saml_def if {
    count(signing_key_compromise_golden_token_golden_saml) > 0
}

_lax_redirect_uri_open_redirect_code_theft_def := {
    "name": "Lax redirect_uri / open-redirect code theft",
    "description": "Wildcard, localhost, or path-traversable Valid Redirect URIs let an attacker exfiltrate the authorization code or token to an attacker-controlled URL, yielding account takeover \u2014 repeatedly seen as real Keycloak CVEs. RFC 9700 mandates exact-string redirect_uri matching.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1528",
            "attributes": {
                "justification": "Adversaries can steal application access tokens as a means of acquiring credentials to access remote systems and resources. A lax or open-redirect redirect_uri on the identity provider sends the OAuth authorization code or token to an attacker-controlled URL, which is exactly the theft of an application access token that T1528 scopes; the Description also places this in the OAuth Authorization Code Grant flow with user action required."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

lax_redirect_uri_open_redirect_code_theft[_lax_redirect_uri_open_redirect_code_theft_def] if {
    not input.redirect_uri_exact_match_enforced
}

exposures contains _lax_redirect_uri_open_redirect_code_theft_def if {
    count(lax_redirect_uri_open_redirect_code_theft) > 0
}

_jwt_algorithm_confusion_alg_none_rs256_hs256_def := {
    "name": "JWT algorithm confusion / alg:none / RS256->HS256",
    "description": "Issuing or accepting symmetric (HS256) or 'none' token signatures lets an attacker forge tokens by switching the alg header or signing with the public key as an HS256 secret. RFC 8725 requires asymmetric signing (RS256/ES256) with the verifier pinning the algorithm.",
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
                "justification": "Adversaries may forge credential materials that can be used to gain access to web applications or Internet services. An identity provider that accepts alg:none or RS256->HS256 key-confusion signatures lets an adversary mint new, self-signed JWTs. That is forging web credentials, which T1606 covers, not stealing them; the page separates this from T1539/T1528 because the credentials are new and forged by the adversary. The parent id is correct: a JWT is neither a web cookie (T1606.001) nor a SAML token (T1606.002)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

jwt_algorithm_confusion_alg_none_rs256_hs256[_jwt_algorithm_confusion_alg_none_rs256_hs256_def] if {
    input.accepts_alg_none == true
}

jwt_algorithm_confusion_alg_none_rs256_hs256[_jwt_algorithm_confusion_alg_none_rs256_hs256_def] if {
    input.rs256_to_hs256_confusion_possible == true
}

jwt_algorithm_confusion_alg_none_rs256_hs256[_jwt_algorithm_confusion_alg_none_rs256_hs256_def] if {
    input.access_token_signature_algorithm in ["HS256", "HS384", "HS512", "none"]
}

jwt_algorithm_confusion_alg_none_rs256_hs256[_jwt_algorithm_confusion_alg_none_rs256_hs256_def] if {
    not input.signature_algorithm_pinned_server_side
}

exposures contains _jwt_algorithm_confusion_alg_none_rs256_hs256_def if {
    count(jwt_algorithm_confusion_alg_none_rs256_hs256) > 0
}

_insecure_oauth_flow_authorization_code_interception_without_pkce_def := {
    "name": "Insecure OAuth flow / authorization-code interception without PKCE",
    "description": "Public clients without PKCE (S256), or with the deprecated Implicit or ROPC grants enabled, let an intercepted authorization code be redeemed by an attacker; missing state/nonce additionally enables CSRF and replay. RFC 9700 mandates PKCE for all client types and deprecates Implicit/ROPC.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1528",
            "attributes": {
                "justification": "Adversaries can steal application access tokens as a means of acquiring credentials to access remote systems and resources. Without PKCE, or with Implicit/ROPC grants and no state/nonce, an intercepted authorization code can be redeemed, or a token taken from the front channel, so the adversary obtains the victim's OAuth access token. That is the token theft T1528 covers, and the Description names the Authorization Code Grant flow as its OAuth setting."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

insecure_oauth_flow_authorization_code_interception_without_pkce[_insecure_oauth_flow_authorization_code_interception_without_pkce_def] if {
    not input.pkce_required
}

insecure_oauth_flow_authorization_code_interception_without_pkce[_insecure_oauth_flow_authorization_code_interception_without_pkce_def] if {
    not input.pkce_method_s256_required
}

insecure_oauth_flow_authorization_code_interception_without_pkce[_insecure_oauth_flow_authorization_code_interception_without_pkce_def] if {
    input.code_challenge_method_plain_accepted == true
}

insecure_oauth_flow_authorization_code_interception_without_pkce[_insecure_oauth_flow_authorization_code_interception_without_pkce_def] if {
    input.implicit_or_ropc_grant_enabled == true
}

insecure_oauth_flow_authorization_code_interception_without_pkce[_insecure_oauth_flow_authorization_code_interception_without_pkce_def] if {
    not input.oauth_state_bound_and_verified
}

insecure_oauth_flow_authorization_code_interception_without_pkce[_insecure_oauth_flow_authorization_code_interception_without_pkce_def] if {
    not input.oidc_nonce_validated
}

exposures contains _insecure_oauth_flow_authorization_code_interception_without_pkce_def if {
    count(insecure_oauth_flow_authorization_code_interception_without_pkce) > 0
}

_saml_assertion_forgery_signature_wrapping_replay_def := {
    "name": "SAML assertion forgery / signature-wrapping / replay",
    "description": "Unsigned or improperly-verified assertions, missing AudienceRestriction, or absent InResponseTo/replay-cache binding let an attacker inject or replay SAML assertions to impersonate users across SPs. NIST SP 800-63C requires signed assertions and that every RP check the audience.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1606.002",
            "attributes": {
                "justification": "Unsigned or unverified assertions without an audience restriction let an attacker forge a SAML assertion that relying parties accept as a legitimate sign-in."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

saml_assertion_forgery_signature_wrapping_replay[_saml_assertion_forgery_signature_wrapping_replay_def] if {
    not input.saml_assertion_signature_verified
}

saml_assertion_forgery_signature_wrapping_replay[_saml_assertion_forgery_signature_wrapping_replay_def] if {
    not input.saml_audience_restriction_strict
}

saml_assertion_forgery_signature_wrapping_replay[_saml_assertion_forgery_signature_wrapping_replay_def] if {
    not input.saml_recipient_inresponseto_matched
}

saml_assertion_forgery_signature_wrapping_replay[_saml_assertion_forgery_signature_wrapping_replay_def] if {
    not input.saml_assertion_replay_cache_active
}

exposures contains _saml_assertion_forgery_signature_wrapping_replay_def if {
    count(saml_assertion_forgery_signature_wrapping_replay) > 0
}

_missing_audience_restriction_cross_rp_token_replay_def := {
    "name": "Missing audience restriction / cross-RP token replay",
    "description": "Assertions or tokens minted without a per-RP audience (aud) bound and signed over iss/aud/sub/exp can be replayed at a different relying party, escalating one RP's token into federated access. NIST SP 800-63C: all RPs SHALL check the audience.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.001",
            "attributes": {
                "justification": "Therefore, compromise of the token can grant the adversary access to resources of other sites through a malicious application. An IdP that issues tokens without a per-RP audience lets a validly issued token be replayed at a different relying party; that is the use of an obtained application access token to reach another site's resources, which T1550.001 covers (audience confusion / replay of a validly issued token is the canonical T1550.001 case, as opposed to forged assertions under T1606)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

missing_audience_restriction_cross_rp_token_replay[_missing_audience_restriction_cross_rp_token_replay_def] if {
    not input.audience_claim_validated
}

missing_audience_restriction_cross_rp_token_replay[_missing_audience_restriction_cross_rp_token_replay_def] if {
    not input.issuer_claim_validated
}

missing_audience_restriction_cross_rp_token_replay[_missing_audience_restriction_cross_rp_token_replay_def] if {
    not input.expiry_claim_validated
}

exposures contains _missing_audience_restriction_cross_rp_token_replay_def if {
    count(missing_audience_restriction_cross_rp_token_replay) > 0
}

_weak_phishable_mfa_and_credential_brute_force_on_the_idp_def := {
    "name": "Weak / phishable MFA and credential brute force on the IdP",
    "description": "Password-only or phishable (SMS/push) MFA \u2014 especially on realm/admin accounts \u2014 plus no brute-force lockout leaves the IdP login front door open to credential stuffing and AiTM proxy phishing that mints a federated session. Only phishing-resistant FIDO/WebAuthn defeats AiTM (NIST SP 800-63B AAL2/AAL3).",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1110",
            "attributes": {
                "justification": "Without knowledge of the password for an account or set of accounts, an adversary may systematically guess the password using a repetitive or iterative mechanism. Password-only IdP and admin logins with no lockout leave the login open to repeated guessing and credential stuffing, which is the act T1110 covers. T1110.004 (Credential Stuffing) is the more precise child."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1621",
            "attributes": {
                "justification": "To circumvent this, adversaries may abuse the automatic generation of push notifications to MFA services such as Duo Push, Microsoft Authenticator, Okta, or similar services to have the user grant access to their account."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1598.003",
            "attributes": {
                "justification": "Adversaries can use phishing kits such as `EvilProxy` and `Evilginx2` to perform adversary-in-the-middle phishing by proxying the connection between the victim and the legitimate website. On a successful login, the victim is redirected to the legitimate website, while the adversary captures their session cookie (i.e., [Steal Web Session Cookie](https://attack.mitre.org/techniques/T1539)) in addition to their username and password. On an IdP with password-only or phishable MFA, an adversary can use a spearphishing link to a cloned or proxied corporate login portal to harvest credentials and session cookies. T1598.003's description covers exactly that act, including AiTM kits that capture cookies and bypass MFA. If this is framed as initial access rather than reconnaissance, T1566.002 fits too."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

weak_phishable_mfa_and_credential_brute_force_on_the_idp[_weak_phishable_mfa_and_credential_brute_force_on_the_idp_def] if {
    not input.mfa_available
}

weak_phishable_mfa_and_credential_brute_force_on_the_idp[_weak_phishable_mfa_and_credential_brute_force_on_the_idp_def] if {
    not input.phishing_resistant_authenticator_required
}

weak_phishable_mfa_and_credential_brute_force_on_the_idp[_weak_phishable_mfa_and_credential_brute_force_on_the_idp_def] if {
    not input.admin_mfa_enforced
}

weak_phishable_mfa_and_credential_brute_force_on_the_idp[_weak_phishable_mfa_and_credential_brute_force_on_the_idp_def] if {
    not input.rate_limiting_or_lockout_enabled
}

weak_phishable_mfa_and_credential_brute_force_on_the_idp[_weak_phishable_mfa_and_credential_brute_force_on_the_idp_def] if {
    not input.breached_password_screening_enabled
}

weak_phishable_mfa_and_credential_brute_force_on_the_idp[_weak_phishable_mfa_and_credential_brute_force_on_the_idp_def] if {
    not input.admin_phishing_resistant_mfa_enforced
}

exposures contains _weak_phishable_mfa_and_credential_brute_force_on_the_idp_def if {
    count(weak_phishable_mfa_and_credential_brute_force_on_the_idp) > 0
}

_refresh_token_theft_without_rotation_def := {
    "name": "Refresh-token theft without rotation",
    "description": "A stolen long-lived refresh token grants indefinite access when rotation with reuse-detection (and sender-constraining via DPoP/mTLS) is absent; without rotation a reused token is never flagged as compromise. RFC 9700 prescribes refresh-token rotation with reuse detection.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.2,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.001",
            "attributes": {
                "justification": "A stolen refresh token reused without rotation/reuse-detection or sender-constraining is the Application Access Token sub-technique \u2014 the adversary authenticates with a captured token instead of credentials, indefinitely."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1528",
            "attributes": {
                "justification": "Steal Application Access Token \u2014 the precondition of this exposure; the long-lived non-rotating refresh token is the high-value token an adversary steals to gain persistent access."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

refresh_token_theft_without_rotation[_refresh_token_theft_without_rotation_def] if {
    not input.refresh_token_rotation_enabled
}

refresh_token_theft_without_rotation[_refresh_token_theft_without_rotation_def] if {
    not input.server_side_revocation_supported
}

refresh_token_theft_without_rotation[_refresh_token_theft_without_rotation_def] if {
    not input.sender_constrained
    not input.refresh_token_rotation_enabled
}

exposures contains _refresh_token_theft_without_rotation_def if {
    count(refresh_token_theft_without_rotation) > 0
}

_over_broad_client_scopes_over_privileged_clients_def := {
    "name": "Over-broad client scopes / over-privileged clients",
    "description": "Full-Scope-Allowed or excessively-scoped clients receive tokens carrying every realm role regardless of need; compromise of one such client then yields broad federated access. Least privilege requires explicitly mapped per-client scopes.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1550.001",
            "attributes": {
                "justification": "Adversaries may use stolen application access tokens to bypass the typical authentication process and access restricted accounts, information, or services on remote systems. Over-broad client scopes mean every token the IdP issues to a full-scope client carries every role, so an adversary who steals one of those tokens and replays it reaches the broad set of federated services the span describes."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

over_broad_client_scopes_over_privileged_clients[_over_broad_client_scopes_over_privileged_clients_def] if {
    input.full_scope_allowed_clients == true
}

over_broad_client_scopes_over_privileged_clients[_over_broad_client_scopes_over_privileged_clients_def] if {
    not input.scopes_least_privilege
}

exposures contains _over_broad_client_scopes_over_privileged_clients_def if {
    count(over_broad_client_scopes_over_privileged_clients) > 0
}

_unencrypted_idp_transport_def := {
    "name": "Unencrypted IdP transport",
    "description": "With SSL not required (Keycloak's default), login credentials, authorization codes, and tokens transit the login/token/admin endpoints in cleartext and are sniffable or MITM-able on the network path.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 7.4,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1040",
            "attributes": {
                "justification": "Data captured via this technique may include user credentials, especially those sent over an insecure, unencrypted protocol."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1557",
            "attributes": {
                "justification": "Adversaries may also manipulate DNS and leverage their position in order to intercept user credentials, including access tokens ([Steal Application Access Token](https://attack.mitre.org/techniques/T1528)) and session cookies ([Steal Web Session Cookie](https://attack.mitre.org/techniques/T1539))."
            }
        }
    ],
    "attack_vector": "ADJACENT"
}

unencrypted_idp_transport[_unencrypted_idp_transport_def] if {
    input.ssl_required == "none"
}

unencrypted_idp_transport[_unencrypted_idp_transport_def] if {
    not input.tls_only_transport
}

unencrypted_idp_transport[_unencrypted_idp_transport_def] if {
    input.weak_tls_versions_enabled == true
}

unencrypted_idp_transport[_unencrypted_idp_transport_def] if {
    not input.hsts_enforced
}

exposures contains _unencrypted_idp_transport_def if {
    count(unencrypted_idp_transport) > 0
}

_idp_software_exploitation_unpatched_cve_def := {
    "name": "IdP software exploitation (unpatched CVE)",
    "description": "An internet-facing IdP running an unpatched release is exploited directly for redirect-validation bypass, auth bypass, info disclosure, or RCE \u2014 a prime T1190 target. Real Keycloak advisories (e.g. CVE-2024-8883) require staying at/above the fixed release.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.6,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1190",
            "attributes": {
                "justification": "Adversaries may attempt to exploit a weakness in an Internet-facing host or system to initially access a network. The weakness in the system can be a software bug, a temporary glitch, or a misconfiguration. An unpatched internet-facing identity provider exploited through a known CVE (auth bypass, redirect bypass, RCE) is exploitation of a software bug in an Internet-facing system, which is exactly T1190's scope."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

idp_software_exploitation_unpatched_cve[_idp_software_exploitation_unpatched_cve_def] if {
    not input.software_version_patched
}

idp_software_exploitation_unpatched_cve[_idp_software_exploitation_unpatched_cve_def] if {
    not input.edge_appliance_patched_within_sla
}

idp_software_exploitation_unpatched_cve[_idp_software_exploitation_unpatched_cve_def] if {
    input.unpatched_known_rce_cve == true
}

exposures contains _idp_software_exploitation_unpatched_cve_def if {
    count(idp_software_exploitation_unpatched_cve) > 0
}

_idp_availability_dos_single_point_of_failure_def := {
    "name": "IdP availability / DoS (single point of failure)",
    "description": "Because the IdP gates all authentication, a DoS or single-node failure denies access to every federated application. Clustered HA, health checks, and upstream rate limiting on the public auth/token endpoints bound the blast radius.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "medium",
    "score": 6.5,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1499",
            "attributes": {
                "justification": "A single-node identity provider without rate limiting can be flooded or crashed, and because every federated application depends on it, the outage blocks authentication across the estate (Endpoint Denial of Service, T1499)."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

idp_availability_dos_single_point_of_failure[_idp_availability_dos_single_point_of_failure_def] if {
    not input.clustered_ha_deployed
}

idp_availability_dos_single_point_of_failure[_idp_availability_dos_single_point_of_failure_def] if {
    not input.ddos_protection_in_place
}

idp_availability_dos_single_point_of_failure[_idp_availability_dos_single_point_of_failure_def] if {
    not input.rate_limiting_or_lockout_enabled
}

exposures contains _idp_availability_dos_single_point_of_failure_def if {
    count(idp_availability_dos_single_point_of_failure) > 0
}

_administrator_factor_reset_without_strong_identity_verification_def := {
    "name": "Administrator factor reset without strong identity verification",
    "description": "A caller who impersonates an administrator to the help desk, or who recovers an administrator account through a weak self-service path, has that administrator's password or MFA factors reset and signs in as the administrator. On an identity provider this gives control of every federated application: the attacker can change sign-on policy, add an identity provider, or assign any account to any application. Help-desk resets of highly privileged users' factors were used this way against Okta customers in 2023.",
    "type": "misconfiguration",
    "category": "",
    "criticality": "high",
    "score": 8.1,
    "exploited_by": [
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1566.004",
            "attributes": {
                "justification": "A caller who impersonates an administrator phones the help desk and persuades the staff to reset that administrator's password or MFA factors, which is voice phishing aimed at the help desk. The reference covers the help-desk path, not weak self-service recovery."
            }
        },
        {
            "label": "MitreAttackTechnique",
            "property": "attack_id",
            "value": "T1684.001",
            "attributes": {
                "justification": "The caller poses as the administrator, a person the help desk trusts, so that the help desk resets that administrator's password or MFA factors on the caller's behalf. The reference covers the help-desk path, not weak self-service recovery."
            }
        }
    ],
    "attack_vector": "NETWORK"
}

administrator_factor_reset_without_strong_identity_verification[_administrator_factor_reset_without_strong_identity_verification_def] if {
    not input.admin_factor_reset_requires_strong_verification
}

exposures contains _administrator_factor_reset_without_strong_identity_verification_def if {
    count(administrator_factor_reset_without_strong_identity_verification) > 0
}
