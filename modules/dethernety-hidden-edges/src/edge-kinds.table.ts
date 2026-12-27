// Generated from edge-kinds.json by scripts/generate-table.mjs. Do not edit; edit the JSON and regenerate.
/* eslint-disable */
export const EDGE_KIND_TABLE: unknown = {
  "version": 3,
  "status": "settled",
  "kinds": [
    {
      "kind": "remote-service",
      "fields": []
    },
    {
      "kind": "credential-reuse",
      "fields": [
        {
          "name": "credential_basis",
          "values": [
            "shared_item",
            "default_account",
            "instance_role",
            "kerberos_realm"
          ]
        }
      ]
    },
    {
      "kind": "credential-capture",
      "fields": [
        {
          "name": "transport_state",
          "values": [
            "cleartext",
            "tls_unverified",
            "unstated"
          ]
        },
        {
          "name": "capture_side",
          "values": [
            "initiator_segment",
            "responder_segment",
            "both"
          ]
        }
      ]
    },
    {
      "kind": "host-escape",
      "fields": [
        {
          "name": "escape_vector",
          "values": [
            "configuration",
            "kernel_or_runtime",
            "unstated"
          ]
        }
      ]
    }
  ],
  "rows": [
    {
      "id": "remote-service/rs-1",
      "edge_kind": "remote-service",
      "techniques": [
        "T1021"
      ],
      "anchors": [
        {
          "kind": "securityBoundary",
          "classes": [
            "Network Segment",
            "Management & Monitoring Plane"
          ]
        }
      ],
      "exposed_role": "target",
      "peer_relation": "in-zone",
      "reached_types": [
        "PROCESS"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1021",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "anchor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "Network Segment",
              "exposure": "Lateral movement on a flat tier"
            }
          ],
          "clears": [
            {
              "class": "Network Segment",
              "exposure": "Lateral movement on a flat tier"
            }
          ],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "Network Segment",
              "exposure": "Lateral movement on a flat tier"
            }
          ],
          "clears": [
            {
              "class": "Network Segment",
              "exposure": "Lateral movement on a flat tier"
            }
          ],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "remote_admin_access_hardened"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "control_plane_access_mediated_by_pam_with_recording"
          ],
          "read_from": "anchor",
          "classes": [
            "Management & Monitoring Plane"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Management & Monitoring Plane",
              "exposure": "Direct admin-protocol exposure"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Firewall Policy"
          ],
          "attributes_true": [
            "east_west_microsegmentation_enforced"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "removes",
          "techniques": []
        },
        {
          "control_classes": [
            "Privileged Access Management"
          ],
          "attributes_true": [
            "privileged_access_via_pam_with_session_recording",
            "bastion_mediates_all_admin_access"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "lowers",
          "techniques": []
        },
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "lowers",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1021 Remote Services: valid accounts used to log in to a service that accepts remote connections (mitigations M1035, M1032).",
      "emitters": [
        "dethernety-general/securityBoundary/network-segment/policies.rego:5",
        "dethernety-general/securityBoundary/network-segment/policies.rego:50",
        "dethernety-general/securityBoundary/management-monitoring-plane/policies.rego:123"
      ]
    },
    {
      "id": "remote-service/rs-1f",
      "edge_kind": "remote-service",
      "techniques": [
        "T1021"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": [
            "Secure Remote Access"
          ],
          "flow_end": "responder"
        }
      ],
      "exposed_role": "target",
      "peer_relation": "same-segment",
      "reached_types": [
        "PROCESS"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1021",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "remote_admin_access_hardened"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Firewall Policy"
          ],
          "attributes_true": [
            "east_west_microsegmentation_enforced"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "removes",
          "techniques": []
        },
        {
          "control_classes": [
            "Privileged Access Management"
          ],
          "attributes_true": [
            "privileged_access_via_pam_with_session_recording",
            "bastion_mediates_all_admin_access"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "lowers",
          "techniques": []
        },
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "lowers",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1021 Remote Services: valid accounts used to log in to a service that accepts remote connections (mitigations M1035, M1032).",
      "emitters": [
        "dethernety-general/dataFlow/secure-remote-access/policies.rego:425"
      ]
    },
    {
      "id": "remote-service/rs-2",
      "edge_kind": "remote-service",
      "techniques": [
        "T1021.001",
        "T1021.004"
      ],
      "anchors": [
        {
          "kind": "securityBoundary",
          "classes": [
            "Operating System / Host"
          ]
        }
      ],
      "exposed_role": "target",
      "peer_relation": "segment-outside-anchor",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1021",
        "from_cited": [
          "T1021"
        ],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "remote_admin_access_hardened"
          ],
          "read_from": "anchor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "Operating System / Host",
              "exposure": "Exposed/weak remote administrative access"
            }
          ],
          "clears": [
            {
              "class": "Operating System / Host",
              "exposure": "Exposed/weak remote administrative access"
            }
          ],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Firewall Policy"
          ],
          "attributes_true": [
            "east_west_microsegmentation_enforced"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "removes",
          "techniques": []
        },
        {
          "control_classes": [
            "Privileged Access Management"
          ],
          "attributes_true": [
            "privileged_access_via_pam_with_session_recording",
            "bastion_mediates_all_admin_access"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "lowers",
          "techniques": []
        },
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "lowers",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "admin"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1021.001 RDP and T1021.004 SSH: a password or root administrative login on the host, reached from its segment; it reaches what runs on the host.",
      "emitters": [
        "dethernety-general/securityBoundary/operating-system-host/policies.rego:191"
      ]
    },
    {
      "id": "remote-service/rs-3",
      "edge_kind": "remote-service",
      "techniques": [
        "T1210"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": [
            "Cache / In-Memory Store",
            "Email Server",
            "File Storage / Shared Volume",
            "Monitoring Agent",
            "User Workstation / Endpoint"
          ]
        }
      ],
      "exposed_role": "target",
      "peer_relation": "same-segment",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1210",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Firewall Policy"
          ],
          "attributes_true": [
            "east_west_microsegmentation_enforced"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "removes",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1210 Exploitation of Remote Services: a vulnerable internal service is exploited from another host (mitigations M1030, M1051).",
      "emitters": [
        "dethernety-general/component/cache-in-memory-store/policies.rego:70",
        "dethernety-general/component/email-server/policies.rego:195",
        "dethernety-general/component/file-storage-shared-volume/policies.rego:5",
        "dethernety-general/component/monitoring-agent/policies.rego:170"
      ]
    },
    {
      "id": "remote-service/rs-3f",
      "edge_kind": "remote-service",
      "techniques": [
        "T1210"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": [
            "Internal Service Communication"
          ],
          "flow_end": "responder"
        }
      ],
      "exposed_role": "target",
      "peer_relation": "same-segment",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1210",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "flow",
          "classes": [
            "Internal Service Communication"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "Internal Service Communication",
              "exposure": "Flat pod network (no default-deny NetworkPolicy)"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Firewall Policy"
          ],
          "attributes_true": [
            "east_west_microsegmentation_enforced"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "removes",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1210 Exploitation of Remote Services: a vulnerable internal service is exploited from another host (mitigations M1030, M1051).",
      "emitters": [
        "dethernety-general/dataFlow/internal-service-communication/policies.rego:346"
      ]
    },
    {
      "id": "remote-service/rs-3b",
      "edge_kind": "remote-service",
      "techniques": [
        "T1210"
      ],
      "anchors": [
        {
          "kind": "securityBoundary",
          "classes": [
            "Application Layer"
          ]
        }
      ],
      "exposed_role": "target",
      "peer_relation": "in-zone",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1210",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "east_west_microsegmentation_enforced"
          ],
          "read_from": "anchor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "Application Layer",
              "exposure": "East-west lateral movement on flat app-tier trust"
            }
          ],
          "clears": [
            {
              "class": "Application Layer",
              "exposure": "East-west lateral movement on flat app-tier trust"
            }
          ],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Firewall Policy"
          ],
          "attributes_true": [
            "east_west_microsegmentation_enforced"
          ],
          "credential_item_classes": [],
          "supports": "reached_end_or_ancestor",
          "strength": "removes",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1210 Exploitation of Remote Services: a vulnerable internal service is exploited from another host (mitigations M1030, M1051).",
      "emitters": [
        "dethernety-general/securityBoundary/application-layer/policies.rego:92"
      ]
    },
    {
      "id": "remote-service/rs-4v",
      "edge_kind": "remote-service",
      "techniques": [
        "T1021"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": [
            "VPN Gateway"
          ]
        }
      ],
      "exposed_role": "source",
      "peer_relation": "landing-segment",
      "reached_types": [
        "PROCESS"
      ],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1021",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "vpn_pool_to_trust_segmentation_enforced"
          ],
          "read_from": "anchor",
          "classes": [
            "VPN Gateway"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "permit_any_from_vpn_pool"
          ],
          "read_from": "anchor",
          "classes": [
            "VPN Gateway"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "least_privilege_access_enforced"
          ],
          "read_from": "anchor",
          "classes": [
            "VPN Gateway"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "VPN Gateway",
              "exposure": "Flat internal access after admission"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1021: an admitted VPN session reaches the internal network it lands in.",
      "emitters": [
        "dethernety-general/component/vpn-gateway/policies.rego:184"
      ]
    },
    {
      "id": "remote-service/rs-4a",
      "edge_kind": "remote-service",
      "techniques": [
        "T1021"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": [
            "Administrator"
          ]
        }
      ],
      "exposed_role": "source",
      "peer_relation": "landing-segment",
      "reached_types": [
        "PROCESS"
      ],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1021",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "no_standing_admin_privileges_jit_required"
          ],
          "read_from": "anchor",
          "classes": [
            "Administrator"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Administrator",
              "exposure": "Standing / over-broad privilege exploited for lateral movement"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "least_privilege_admin_scoping"
          ],
          "read_from": "anchor",
          "classes": [
            "Administrator"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Administrator",
              "exposure": "Standing / over-broad privilege exploited for lateral movement"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "privileged_access_via_pam_with_session_recording"
          ],
          "read_from": "anchor",
          "classes": [
            "Administrator"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Administrator",
              "exposure": "Standing / over-broad privilege exploited for lateral movement"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "admin"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1021: a compromised administrator account is valid across the zone its sessions land in.",
      "emitters": [
        "dethernety-general/component/administrator/policies.rego:89"
      ]
    },
    {
      "id": "remote-service/rs-5",
      "edge_kind": "remote-service",
      "techniques": [
        "T1021"
      ],
      "anchors": [
        {
          "kind": "securityBoundary",
          "classes": [
            "Endpoint / Office Environment"
          ]
        }
      ],
      "exposed_role": "source",
      "peer_relation": "zone-egress",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1021",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "user_segment_isolated_from_production_tiers"
          ],
          "read_from": "anchor",
          "classes": [
            "Endpoint / Office Environment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "Endpoint / Office Environment",
              "exposure": "Lateral movement from owned endpoint to internal services"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "admin_protocols_require_pam_and_mfa"
          ],
          "read_from": "anchor",
          "classes": [
            "Endpoint / Office Environment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Endpoint / Office Environment",
              "exposure": "Lateral movement from owned endpoint to internal services"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "segment_boundary_enforced"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "inter_segment_traffic_filtered_by_identity"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Network Access Control"
          ],
          "attributes_true": [
            "user_segment_isolated_from_production_tiers"
          ],
          "credential_item_classes": [],
          "supports": "anchor",
          "strength": "removes",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1021: from an owned endpoint in the user environment to internal services outside it.",
      "emitters": [
        "dethernety-general/securityBoundary/endpoint-office-environment/policies.rego:67"
      ]
    },
    {
      "id": "credential-reuse/cr-1",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1078",
        "T1078.004",
        "T1550",
        "T1550.001",
        "T1550.004",
        "T1552",
        "T1552.001",
        "T1552.004"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": []
        },
        {
          "kind": "data",
          "classes": []
        }
      ],
      "exposed_role": "credential",
      "peer_relation": "shared-credential",
      "credential_flows": "both",
      "reached_types": [],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078",
        "from_cited": [
          "T1550",
          "T1078"
        ],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "flow",
          "classes": [
            "Internal Service Communication"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Data Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "flow",
          "classes": [
            "Database Query"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "credential_guard_enabled"
          ],
          "read_from": "foothold",
          "classes": [
            "User Workstation / Endpoint"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "User Workstation / Endpoint",
              "exposure": "Local credential theft and reuse"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "sender_constrained"
          ],
          "read_from": "credential_item",
          "classes": [
            "Authentication Tokens"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "removes"
        },
        {
          "attributes": [
            "sender_constrained"
          ],
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "removes"
        },
        {
          "attributes": [
            "audience_claim_validated"
          ],
          "read_from": "reached_end",
          "classes": [
            "API Gateway",
            "Identity Provider"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Identity Provider",
              "exposure": "Missing audience restriction / cross-RP token replay"
            }
          ],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        },
        {
          "attributes": [
            "session_binding_or_short_session_lifetime"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Management & Monitoring Plane"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        },
        {
          "attributes": [
            "session_binding_or_short_session_lifetime"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Endpoint / Office Environment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [
            "User Credentials"
          ],
          "supports": "reached_end",
          "strength": "lowers",
          "techniques": [
            "T1078",
            "T1078.004",
            "T1552",
            "T1552.001",
            "T1552.004"
          ]
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1552 Unsecured Credentials, T1555 Credentials from Password Stores and T1003 OS Credential Dumping obtain a credential; T1078 Valid Accounts and T1550 Use Alternate Authentication Material use it where it is accepted.",
      "emitters": [
        "dethernety-general/component/application-service/policies.rego:321",
        "dethernety-general/component/relational-database/policies.rego:91",
        "dethernety-general/data/user-credentials/policies.rego:170",
        "dethernety-general/data/authentication-tokens/policies.rego:249"
      ]
    },
    {
      "id": "credential-reuse/cr-1b",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1078",
        "T1078.004",
        "T1550",
        "T1550.001",
        "T1550.004",
        "T1552"
      ],
      "anchors": [
        {
          "kind": "securityBoundary",
          "classes": [
            "Application Layer",
            "Data Layer",
            "Management & Monitoring Plane",
            "Network Perimeter",
            "Managed Runtime",
            "SaaS Tenant",
            "Container"
          ]
        }
      ],
      "exposed_role": "credential",
      "peer_relation": "shared-credential",
      "credential_flows": "both",
      "reached_types": [],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078",
        "from_cited": [
          "T1550",
          "T1078"
        ],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "flow",
          "classes": [
            "Internal Service Communication"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Data Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Data Layer",
              "exposure": "Anonymous/shared-credential crossing of the boundary"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "flow",
          "classes": [
            "Database Query"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "credential_guard_enabled"
          ],
          "read_from": "foothold",
          "classes": [
            "User Workstation / Endpoint"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "sender_constrained"
          ],
          "read_from": "credential_item",
          "classes": [
            "Authentication Tokens"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "removes"
        },
        {
          "attributes": [
            "sender_constrained"
          ],
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "removes"
        },
        {
          "attributes": [
            "audience_claim_validated"
          ],
          "read_from": "reached_end",
          "classes": [
            "API Gateway",
            "Identity Provider"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        },
        {
          "attributes": [
            "session_binding_or_short_session_lifetime"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Management & Monitoring Plane"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Management & Monitoring Plane",
              "exposure": "Admin credential theft and session-token replay"
            }
          ],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        },
        {
          "attributes": [
            "session_binding_or_short_session_lifetime"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Endpoint / Office Environment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [
            "User Credentials"
          ],
          "supports": "reached_end",
          "strength": "lowers",
          "techniques": [
            "T1078",
            "T1078.004",
            "T1552"
          ]
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "A credential exposure on a zone boundary anchors on the credential items its components carry; coarser than one component, so capped at medium.",
      "emitters": [
        "dethernety-general/securityBoundary/application-layer/policies.rego:120",
        "dethernety-general/securityBoundary/saas-tenant/policies.rego:5"
      ]
    },
    {
      "id": "credential-reuse/cr-1s",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1555",
        "T1555.003",
        "T1555.006"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": []
        },
        {
          "kind": "data",
          "classes": []
        }
      ],
      "exposed_role": "credential",
      "peer_relation": "shared-credential",
      "credential_flows": "received",
      "reached_types": [],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "flow",
          "classes": [
            "Internal Service Communication"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Data Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "flow",
          "classes": [
            "Database Query"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "credential_guard_enabled"
          ],
          "read_from": "foothold",
          "classes": [
            "User Workstation / Endpoint"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "User Workstation / Endpoint",
              "exposure": "Local credential theft and reuse"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [
            "User Credentials"
          ],
          "supports": "reached_end",
          "strength": "lowers",
          "techniques": [
            "T1555",
            "T1555.003",
            "T1555.006"
          ]
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1552 Unsecured Credentials, T1555 Credentials from Password Stores and T1003 OS Credential Dumping obtain a credential; T1078 Valid Accounts and T1550 Use Alternate Authentication Material use it where it is accepted.",
      "emitters": [
        "dethernety-general/component/user-workstation-endpoint/policies.rego:133",
        "dethernety-general/data/user-credentials/policies.rego:449"
      ]
    },
    {
      "id": "credential-reuse/cr-1d",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1003",
        "T1003.001"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": []
        }
      ],
      "exposed_role": "credential",
      "peer_relation": "shared-credential",
      "credential_flows": "received",
      "reached_types": [],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "low",
      "path": {
        "default": "T1078",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "flow",
          "classes": [
            "Internal Service Communication"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Data Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "flow",
          "classes": [
            "Database Query"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "credential_guard_enabled"
          ],
          "read_from": "foothold",
          "classes": [
            "User Workstation / Endpoint"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "User Workstation / Endpoint",
              "exposure": "Local credential theft and reuse"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "host_credential_files_access_restricted"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "windows_lsass_credential_protection_enabled"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [
            "User Credentials"
          ],
          "supports": "reached_end",
          "strength": "lowers",
          "techniques": [
            "T1003",
            "T1003.001"
          ]
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "admin",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1003 OS Credential Dumping: material harvested by an administrative user or SYSTEM on the holder is used where it is accepted.",
      "emitters": [
        "dethernety-general/component/user-workstation-endpoint/policies.rego:133"
      ]
    },
    {
      "id": "credential-reuse/cr-1db",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1003",
        "T1003.001",
        "T1003.008"
      ],
      "anchors": [
        {
          "kind": "securityBoundary",
          "classes": [
            "Operating System / Host"
          ]
        }
      ],
      "exposed_role": "credential",
      "peer_relation": "shared-credential",
      "credential_flows": "received",
      "reached_types": [],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "low",
      "path": {
        "default": "T1078",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "flow",
          "classes": [
            "Internal Service Communication"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Data Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "flow",
          "classes": [
            "Database Query"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "credential_guard_enabled"
          ],
          "read_from": "foothold",
          "classes": [
            "User Workstation / Endpoint"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "host_credential_files_access_restricted"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Operating System / Host",
              "exposure": "On-host credential / secret exposure"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "windows_lsass_credential_protection_enabled"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Operating System / Host",
              "exposure": "On-host credential / secret exposure"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [
            "User Credentials"
          ],
          "supports": "reached_end",
          "strength": "lowers",
          "techniques": [
            "T1003",
            "T1003.001",
            "T1003.008"
          ]
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "admin",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1003 OS Credential Dumping on a host: the credential items of the components on it are used where they are accepted; capped at medium.",
      "emitters": [
        "dethernety-general/securityBoundary/operating-system-host/policies.rego:115"
      ]
    },
    {
      "id": "credential-reuse/cr-1f",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1078",
        "T1550",
        "T1550.001",
        "T1550.004",
        "T1552",
        "T1552.001",
        "T1003.007"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": []
        }
      ],
      "exposed_role": "credential",
      "peer_relation": "shared-credential",
      "credential_flows": "both",
      "reached_types": [],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078",
        "from_cited": [
          "T1550",
          "T1078"
        ],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "shared_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "shared_service_credentials_used"
          ],
          "read_from": "flow",
          "classes": [
            "Internal Service Communication"
          ],
          "polarity": "true_enables",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": []
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Data Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "per_workload_db_identity_used"
          ],
          "read_from": "flow",
          "classes": [
            "Database Query"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Database Query",
              "exposure": "Long-lived shared DB credentials reused indefinitely"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "credential_guard_enabled"
          ],
          "read_from": "foothold",
          "classes": [
            "User Workstation / Endpoint"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "sender_constrained"
          ],
          "read_from": "credential_item",
          "classes": [
            "Authentication Tokens"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "removes"
        },
        {
          "attributes": [
            "sender_constrained"
          ],
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "API Call",
              "exposure": "Stolen-bearer-token replay"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Bearer access token theft and replay from a different sender"
            }
          ],
          "clears": [
            {
              "class": "API Call",
              "exposure": "Stolen-bearer-token replay"
            }
          ],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "removes"
        },
        {
          "attributes": [
            "audience_claim_validated"
          ],
          "read_from": "reached_end",
          "classes": [
            "API Gateway",
            "Identity Provider"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        },
        {
          "attributes": [
            "session_binding_or_short_session_lifetime"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Management & Monitoring Plane"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        },
        {
          "attributes": [
            "session_binding_or_short_session_lifetime"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Endpoint / Office Environment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [
            "T1550",
            "T1550.001",
            "T1550.004"
          ],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [
            "User Credentials"
          ],
          "supports": "reached_end",
          "strength": "lowers",
          "techniques": [
            "T1078",
            "T1552",
            "T1552.001",
            "T1003.007"
          ]
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "A credential exposure on a flow anchors on the credential items the flow carries: the holders and acceptors of the same item are paired, wherever the leak sits.",
      "emitters": [
        "dethernety-general/dataFlow/database-query/policies.rego:317",
        "dethernety-general/dataFlow/authentication-exchange/policies.rego:285",
        "dethernety-general/dataFlow/secret-retrieval/policies.rego:405"
      ]
    },
    {
      "id": "credential-reuse/cr-2",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1078.001"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": []
        }
      ],
      "exposed_role": "target",
      "peer_relation": "same-segment",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078.001",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "default_accounts_removed_or_changed"
          ],
          "read_from": "reached_end",
          "classes": [
            "Application Service",
            "Firewall",
            "Message Queue",
            "Monitoring & SIEM Service",
            "Network Router",
            "Object Storage",
            "Relational Database",
            "VPN Gateway"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "Firewall",
              "exposure": "Internet-exposed management plane with default or weak admin credentials"
            },
            {
              "class": "Message Queue",
              "exposure": "Default / anonymous / weak broker authentication"
            },
            {
              "class": "Network Router",
              "exposure": "Weak / cleartext management credentials and missing AAA"
            },
            {
              "class": "Relational Database",
              "exposure": "Weak or trust authentication"
            },
            {
              "class": "VPN Gateway",
              "exposure": "Internet-exposed management interface / default credentials"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Multi-Factor Authentication"
          ],
          "attributes_true": [
            "mfa_enforced_for_admin"
          ],
          "credential_item_classes": [],
          "supports": "reached_end",
          "strength": "lowers",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "admin"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1078.001 Default Accounts: a default or unchanged account is public knowledge, so any peer in the segment can use it.",
      "emitters": [
        "dethernety-general/component/message-queue/policies.rego:5",
        "dethernety-general/component/firewall/policies.rego:87",
        "dethernety-general/component/vpn-gateway/policies.rego:216"
      ]
    },
    {
      "id": "credential-reuse/cr-2f",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1078.001"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": [
            "SNMP Monitoring"
          ],
          "flow_end": "responder"
        }
      ],
      "exposed_role": "target",
      "peer_relation": "same-segment",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078.001",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "reached_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        }
      ],
      "control_breakers": [],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "admin"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1078.001 Default Accounts: a default community on the polled agent is usable from any peer in its segment.",
      "emitters": [
        "dethernety-general/dataFlow/snmp-monitoring/policies.rego:33"
      ]
    },
    {
      "id": "credential-reuse/cr-3",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1552.005"
      ],
      "anchors": [
        {
          "kind": "securityBoundary",
          "classes": [
            "Operating System / Host"
          ]
        },
        {
          "kind": "component",
          "classes": [
            "Application Service"
          ]
        }
      ],
      "exposed_role": "source",
      "peer_relation": "instance-role-reach",
      "reached_types": [
        "PROCESS",
        "STORE",
        "EXTERNAL_ENTITY"
      ],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078.004",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "instance_metadata_service_hardened"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Operating System / Host",
              "exposure": "Cloud instance-credential theft via IMDS"
            }
          ],
          "clears": [
            {
              "class": "Operating System / Host",
              "exposure": "Cloud instance-credential theft via IMDS"
            }
          ],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "cloud_metadata_endpoint_blocked"
          ],
          "read_from": "foothold",
          "classes": [
            "Application Service"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "Application Service",
              "exposure": "Server-side request forgery (SSRF)"
            }
          ],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "cloud_metadata_endpoint_blocked"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        }
      ],
      "control_breakers": [],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1552.005 Cloud Instance Metadata API: the instance role credential is read from the metadata service and used at the cloud services the host reaches (T1078.004).",
      "emitters": [
        "dethernety-general/securityBoundary/operating-system-host/policies.rego:159",
        "dethernety-general/component/application-service/policies.rego:137"
      ]
    },
    {
      "id": "credential-reuse/cr-3f",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1552.005",
        "T1552.007"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": [
            "API Call",
            "Internal Service Communication"
          ],
          "flow_end": "initiator"
        }
      ],
      "exposed_role": "source",
      "peer_relation": "instance-role-reach",
      "reached_types": [
        "PROCESS",
        "STORE",
        "EXTERNAL_ENTITY"
      ],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078.004",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "instance_metadata_service_hardened"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "cloud_metadata_endpoint_blocked"
          ],
          "read_from": "foothold",
          "classes": [
            "Application Service"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "cloud_metadata_endpoint_blocked"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Application Layer"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "removes"
        }
      ],
      "control_breakers": [],
      "defaults": {
        "required_capability": "opportunistic",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1552.005 and T1552.007: a workload that can be made to fetch the metadata or container API yields the instance or workload credential (T1078.004).",
      "emitters": [
        "dethernety-general/dataFlow/api-call/policies.rego:386",
        "dethernety-general/dataFlow/internal-service-communication/policies.rego:458"
      ]
    },
    {
      "id": "credential-reuse/cr-4",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1558.003",
        "T1558.004"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": [
            "Kerberos Authentication"
          ],
          "flow_end": "initiator"
        }
      ],
      "exposed_role": "target",
      "peer_relation": "kerberos-realm",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [
        "PROCESS",
        "EXTERNAL_ENTITY"
      ],
      "managed_foothold": "keep",
      "path": {
        "default": "T1078.002",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "kerberos_preauthentication_required"
          ],
          "read_from": "flow",
          "classes": [
            "Kerberos Authentication"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Kerberos Authentication",
              "exposure": "Missing pre-authentication (AS-REP roasting)"
            }
          ],
          "clears": [],
          "techniques": [
            "T1558.004"
          ],
          "strength": "lowers"
        },
        {
          "attributes": [
            "service_accounts_use_gmsa_or_strong_random_keys"
          ],
          "read_from": "flow",
          "classes": [
            "Kerberos Authentication"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Kerberos Authentication",
              "exposure": "Weak service-account keys (Kerberoasting)"
            }
          ],
          "clears": [],
          "techniques": [
            "T1558.003"
          ],
          "strength": "lowers"
        }
      ],
      "control_breakers": [],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "low",
      "provenance": "ATT&CK v19 T1558.003 Kerberoasting and T1558.004 AS-REP Roasting: a crackable key of the principal is used as its valid domain account (T1078.002) by any realm member.",
      "emitters": [
        "dethernety-general/dataFlow/kerberos-authentication/policies.rego:5"
      ]
    },
    {
      "id": "credential-reuse/cr-4b",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1558",
        "T1558.002",
        "T1550.003"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": [
            "Kerberos Authentication"
          ],
          "flow_end": "initiator"
        }
      ],
      "exposed_role": "source",
      "peer_relation": "kerberos-realm",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1550.003",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "host_credential_files_access_restricted"
          ],
          "read_from": "anchor_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "windows_lsass_credential_protection_enabled"
          ],
          "read_from": "anchor_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [],
      "defaults": {
        "required_capability": "advanced",
        "required_privilege": "user",
        "granted_privilege": "user"
      },
      "tier_cap": "low",
      "provenance": "ATT&CK v19 T1558 Steal or Forge Kerberos Tickets enables Pass the Ticket (T1550.003) at the other services of the realm.",
      "emitters": [
        "dethernety-general/dataFlow/kerberos-authentication/policies.rego:147"
      ]
    },
    {
      "id": "credential-reuse/cr-4c",
      "edge_kind": "credential-reuse",
      "techniques": [
        "T1558.001"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": [
            "Kerberos Authentication"
          ],
          "flow_end": "responder"
        }
      ],
      "exposed_role": "source",
      "peer_relation": "kerberos-realm",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [],
      "managed_foothold": "keep",
      "path": {
        "default": "T1550.003",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [],
      "control_breakers": [],
      "defaults": {
        "required_capability": "advanced",
        "required_privilege": "admin",
        "granted_privilege": "admin"
      },
      "tier_cap": "low",
      "provenance": "ATT&CK v19 T1558.001 Golden Ticket: the KDC key forges tickets for any principal, usable at every service of the realm (T1550.003).",
      "emitters": [
        "dethernety-general/dataFlow/kerberos-authentication/policies.rego:111"
      ]
    },
    {
      "id": "credential-capture/cc-1",
      "edge_kind": "credential-capture",
      "techniques": [
        "T1040"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": []
        }
      ],
      "exposed_role": "capture",
      "peer_relation": "capture-footholds",
      "reached_types": [],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "low",
      "path": {
        "default": "T1078",
        "from_cited": [],
        "by_item_class": [
          {
            "item_class": "Authentication Tokens",
            "technique": "T1550.001"
          }
        ]
      },
      "attribute_breakers": [
        {
          "attributes": [
            "encryption_in_transit"
          ],
          "answers": {
            "encryption_in_transit": {
              "true": [
                "required"
              ],
              "false": [
                "none"
              ]
            }
          },
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange",
            "Certificate Enrollment",
            "Database Query",
            "Deployment & Update Flow",
            "File Share Access",
            "HTTP/S Request",
            "Inter-Broker Replication",
            "Internal Service Communication",
            "LDAP / Directory Access",
            "Log & Telemetry Collection",
            "Mail Relay",
            "Mail Submission",
            "Message Publish/Consume",
            "Metrics Scrape",
            "Secret Retrieval",
            "Secure Remote Access"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "API Call",
              "exposure": "Cleartext connection"
            },
            {
              "class": "API Call",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Database Query",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Database Query",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "File Share Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "File Share Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Cleartext connection"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Relay",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Relay",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Submission",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Submission",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Encryption can be avoided"
            }
          ],
          "clears": [
            {
              "class": "API Call",
              "exposure": "Cleartext connection"
            },
            {
              "class": "API Call",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Database Query",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Database Query",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "File Share Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "File Share Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Cleartext connection"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Relay",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Relay",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Submission",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Submission",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Encryption can be avoided"
            }
          ],
          "bypassed_when": [
            {
              "answers": {
                "min_version": [
                  "below_tls1_2",
                  "tls1_2",
                  "other_current",
                  "other_legacy",
                  "unknown"
                ],
                "cipher_policy": [
                  "null_or_anonymous_accepted"
                ]
              },
              "instead": {
                "cipher_policy": "strong_only"
              }
            },
            {
              "answers": {
                "min_version": [
                  "other_legacy"
                ]
              },
              "instead": {
                "min_version": "other_current"
              }
            }
          ],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Encryption in Transit"
          ],
          "attributes_true": [
            "tls_only_transport",
            "service_to_service_mtls_enforced"
          ],
          "credential_item_classes": [],
          "supports": "flow",
          "strength": "removes",
          "techniques": []
        },
        {
          "control_classes": [
            "Encryption in Transit"
          ],
          "attributes_true": [],
          "credential_item_classes": [],
          "supports": "flow",
          "strength": "lowers",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "admin",
        "granted_privilege": "user"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1040 Network Sniffing and T1557 Adversary-in-the-Middle: a credential crossing the flow is read or intercepted next to it and used where it is accepted.",
      "emitters": [
        "dethernety-general/dataFlow/database-query/policies.rego:5",
        "dethernety-general/dataFlow/ldap-directory-access/policies.rego:5"
      ]
    },
    {
      "id": "credential-capture/cc-2",
      "edge_kind": "credential-capture",
      "techniques": [
        "T1557"
      ],
      "anchors": [
        {
          "kind": "dataFlow",
          "classes": []
        }
      ],
      "exposed_role": "capture",
      "peer_relation": "capture-footholds",
      "reached_types": [],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "low",
      "path": {
        "default": "T1078",
        "from_cited": [],
        "by_item_class": [
          {
            "item_class": "Authentication Tokens",
            "technique": "T1550.001"
          }
        ]
      },
      "attribute_breakers": [
        {
          "attributes": [
            "encryption_in_transit"
          ],
          "answers": {
            "encryption_in_transit": {
              "true": [
                "required"
              ],
              "false": [
                "none"
              ]
            }
          },
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange",
            "Certificate Enrollment",
            "Database Query",
            "Deployment & Update Flow",
            "File Share Access",
            "HTTP/S Request",
            "Inter-Broker Replication",
            "Internal Service Communication",
            "LDAP / Directory Access",
            "Log & Telemetry Collection",
            "Mail Relay",
            "Mail Submission",
            "Message Publish/Consume",
            "Metrics Scrape",
            "Secret Retrieval",
            "Secure Remote Access"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [
            {
              "class": "API Call",
              "exposure": "Cleartext connection"
            },
            {
              "class": "API Call",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Database Query",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Database Query",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "File Share Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "File Share Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Cleartext connection"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Relay",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Relay",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Submission",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Submission",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Encryption can be avoided"
            }
          ],
          "clears": [
            {
              "class": "API Call",
              "exposure": "Cleartext connection"
            },
            {
              "class": "API Call",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Database Query",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Database Query",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "File Share Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "File Share Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Cleartext connection"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Relay",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Relay",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Submission",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Submission",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Encryption can be avoided"
            }
          ],
          "bypassed_when": [
            {
              "answers": {
                "min_version": [
                  "below_tls1_2",
                  "tls1_2",
                  "other_current",
                  "other_legacy",
                  "unknown"
                ],
                "cipher_policy": [
                  "null_or_anonymous_accepted"
                ]
              },
              "instead": {
                "cipher_policy": "strong_only"
              }
            },
            {
              "answers": {
                "min_version": [
                  "other_legacy"
                ]
              },
              "instead": {
                "min_version": "other_current"
              }
            },
            {
              "answers": {
                "hsts": [
                  "shorter",
                  "none"
                ]
              },
              "instead": {
                "hsts": "one_year_or_more"
              }
            }
          ],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "encryption_in_transit",
            "server_certificate"
          ],
          "answers": {
            "encryption_in_transit": {
              "true": [
                "required"
              ],
              "false": [
                "none"
              ]
            },
            "server_certificate": {
              "true": [
                "trusted_ca",
                "pinned"
              ],
              "false": [
                "not_validated"
              ]
            }
          },
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange",
            "Certificate Enrollment",
            "Database Query",
            "Deployment & Update Flow",
            "File Share Access",
            "HTTP/S Request",
            "Inter-Broker Replication",
            "Internal Service Communication",
            "LDAP / Directory Access",
            "Log & Telemetry Collection",
            "Mail Relay",
            "Mail Submission",
            "Message Publish/Consume",
            "Metrics Scrape",
            "Secret Retrieval",
            "Secure Remote Access"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "API Call",
              "exposure": "Cleartext connection"
            },
            {
              "class": "API Call",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "API Call",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Database Query",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Database Query",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Database Query",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Server not authenticated"
            },
            {
              "class": "File Share Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "File Share Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "File Share Access",
              "exposure": "Server not authenticated"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Cleartext connection"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Server not authenticated"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Mail Relay",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Relay",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Relay",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Mail Submission",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Submission",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Submission",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Server not authenticated"
            }
          ],
          "clears": [
            {
              "class": "API Call",
              "exposure": "Cleartext connection"
            },
            {
              "class": "API Call",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "API Call",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Database Query",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Database Query",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Database Query",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Server not authenticated"
            },
            {
              "class": "File Share Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "File Share Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "File Share Access",
              "exposure": "Server not authenticated"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Cleartext connection"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Server not authenticated"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Mail Relay",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Relay",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Relay",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Mail Submission",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Submission",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Submission",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Server not authenticated"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Server not authenticated"
            }
          ],
          "bypassed_when": [
            {
              "answers": {
                "min_version": [
                  "below_tls1_2",
                  "tls1_2",
                  "other_current",
                  "other_legacy",
                  "unknown"
                ],
                "cipher_policy": [
                  "null_or_anonymous_accepted"
                ]
              },
              "instead": {
                "cipher_policy": "strong_only"
              }
            },
            {
              "answers": {
                "min_version": [
                  "other_legacy"
                ]
              },
              "instead": {
                "min_version": "other_current"
              }
            },
            {
              "answers": {
                "hsts": [
                  "shorter",
                  "none"
                ]
              },
              "instead": {
                "hsts": "one_year_or_more"
              }
            }
          ],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "encryption_in_transit",
            "mutual_tls"
          ],
          "answers": {
            "encryption_in_transit": {
              "true": [
                "required"
              ],
              "false": [
                "none"
              ]
            },
            "mutual_tls": {
              "true": [
                "required"
              ],
              "false": [
                "no"
              ]
            }
          },
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange",
            "Certificate Enrollment",
            "Database Query",
            "Deployment & Update Flow",
            "File Share Access",
            "HTTP/S Request",
            "Inter-Broker Replication",
            "Internal Service Communication",
            "LDAP / Directory Access",
            "Log & Telemetry Collection",
            "Mail Relay",
            "Mail Submission",
            "Message Publish/Consume",
            "Metrics Scrape",
            "Secret Retrieval",
            "Secure Remote Access"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "API Call",
              "exposure": "Cleartext connection"
            },
            {
              "class": "API Call",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Database Query",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Database Query",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "File Share Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "File Share Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Cleartext connection"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Relay",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Relay",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Submission",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Submission",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Encryption can be avoided"
            }
          ],
          "clears": [
            {
              "class": "API Call",
              "exposure": "Cleartext connection"
            },
            {
              "class": "API Call",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Authentication Exchange",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Certificate Enrollment",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Database Query",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Database Query",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Deployment & Update Flow",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "File Share Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "File Share Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Cleartext connection"
            },
            {
              "class": "HTTP/S Request",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Inter-Broker Replication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Internal Service Communication",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "LDAP / Directory Access",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Log & Telemetry Collection",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Relay",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Relay",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Mail Submission",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Mail Submission",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Message Publish/Consume",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Metrics Scrape",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secret Retrieval",
              "exposure": "Encryption can be avoided"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Cleartext connection"
            },
            {
              "class": "Secure Remote Access",
              "exposure": "Encryption can be avoided"
            }
          ],
          "bypassed_when": [
            {
              "answers": {
                "min_version": [
                  "below_tls1_2",
                  "tls1_2",
                  "other_current",
                  "other_legacy",
                  "unknown"
                ],
                "cipher_policy": [
                  "null_or_anonymous_accepted"
                ]
              },
              "instead": {
                "cipher_policy": "strong_only"
              }
            },
            {
              "answers": {
                "min_version": [
                  "other_legacy"
                ]
              },
              "instead": {
                "min_version": "other_current"
              }
            },
            {
              "answers": {
                "hsts": [
                  "shorter",
                  "none"
                ]
              },
              "instead": {
                "hsts": "one_year_or_more"
              }
            }
          ],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Encryption in Transit"
          ],
          "attributes_true": [
            "tls_only_transport",
            "service_to_service_mtls_enforced"
          ],
          "credential_item_classes": [],
          "supports": "flow",
          "strength": "lowers",
          "techniques": []
        },
        {
          "control_classes": [
            "Encryption in Transit"
          ],
          "attributes_true": [],
          "credential_item_classes": [],
          "supports": "flow",
          "strength": "lowers",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "admin",
        "granted_privilege": "user"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1040 Network Sniffing and T1557 Adversary-in-the-Middle: a credential crossing the flow is read or intercepted next to it and used where it is accepted.",
      "emitters": [
        "dethernety-general/dataFlow/api-call/policies.rego:178",
        "dethernety-general/dataFlow/ldap-directory-access/policies.rego:178"
      ]
    },
    {
      "id": "credential-capture/cc-1c",
      "edge_kind": "credential-capture",
      "techniques": [
        "T1040"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": []
        }
      ],
      "exposed_role": "capture",
      "peer_relation": "capture-footholds",
      "reached_types": [],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "low",
      "path": {
        "default": "T1078",
        "from_cited": [],
        "by_item_class": [
          {
            "item_class": "Authentication Tokens",
            "technique": "T1550.001"
          }
        ]
      },
      "attribute_breakers": [
        {
          "attributes": [
            "encryption_in_transit"
          ],
          "answers": {
            "encryption_in_transit": {
              "true": [
                "required"
              ],
              "false": [
                "none"
              ]
            }
          },
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange",
            "Certificate Enrollment",
            "Database Query",
            "Deployment & Update Flow",
            "File Share Access",
            "HTTP/S Request",
            "Inter-Broker Replication",
            "Internal Service Communication",
            "LDAP / Directory Access",
            "Log & Telemetry Collection",
            "Mail Relay",
            "Mail Submission",
            "Message Publish/Consume",
            "Metrics Scrape",
            "Secret Retrieval",
            "Secure Remote Access"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "bypassed_when": [
            {
              "answers": {
                "min_version": [
                  "below_tls1_2",
                  "tls1_2",
                  "other_current",
                  "other_legacy",
                  "unknown"
                ],
                "cipher_policy": [
                  "null_or_anonymous_accepted"
                ]
              },
              "instead": {
                "cipher_policy": "strong_only"
              }
            },
            {
              "answers": {
                "min_version": [
                  "other_legacy"
                ]
              },
              "instead": {
                "min_version": "other_current"
              }
            }
          ],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Encryption in Transit"
          ],
          "attributes_true": [
            "tls_only_transport",
            "service_to_service_mtls_enforced"
          ],
          "credential_item_classes": [],
          "supports": "flow",
          "strength": "removes",
          "techniques": []
        },
        {
          "control_classes": [
            "Encryption in Transit"
          ],
          "attributes_true": [],
          "credential_item_classes": [],
          "supports": "flow",
          "strength": "lowers",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "admin",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1040 Network Sniffing and T1557 Adversary-in-the-Middle: a credential crossing the flow is read or intercepted next to it and used where it is accepted.",
      "emitters": [
        "dethernety-general/component/firewall/policies.rego:141"
      ]
    },
    {
      "id": "credential-capture/cc-2c",
      "edge_kind": "credential-capture",
      "techniques": [
        "T1557"
      ],
      "anchors": [
        {
          "kind": "component",
          "classes": []
        }
      ],
      "exposed_role": "capture",
      "peer_relation": "capture-footholds",
      "reached_types": [],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "low",
      "path": {
        "default": "T1078",
        "from_cited": [],
        "by_item_class": [
          {
            "item_class": "Authentication Tokens",
            "technique": "T1550.001"
          }
        ]
      },
      "attribute_breakers": [
        {
          "attributes": [
            "encryption_in_transit"
          ],
          "answers": {
            "encryption_in_transit": {
              "true": [
                "required"
              ],
              "false": [
                "none"
              ]
            }
          },
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange",
            "Certificate Enrollment",
            "Database Query",
            "Deployment & Update Flow",
            "File Share Access",
            "HTTP/S Request",
            "Inter-Broker Replication",
            "Internal Service Communication",
            "LDAP / Directory Access",
            "Log & Telemetry Collection",
            "Mail Relay",
            "Mail Submission",
            "Message Publish/Consume",
            "Metrics Scrape",
            "Secret Retrieval",
            "Secure Remote Access"
          ],
          "polarity": "true_breaks",
          "high_when": "all_false",
          "own_condition": [],
          "clears": [],
          "bypassed_when": [
            {
              "answers": {
                "min_version": [
                  "below_tls1_2",
                  "tls1_2",
                  "other_current",
                  "other_legacy",
                  "unknown"
                ],
                "cipher_policy": [
                  "null_or_anonymous_accepted"
                ]
              },
              "instead": {
                "cipher_policy": "strong_only"
              }
            },
            {
              "answers": {
                "min_version": [
                  "other_legacy"
                ]
              },
              "instead": {
                "min_version": "other_current"
              }
            },
            {
              "answers": {
                "hsts": [
                  "shorter",
                  "none"
                ]
              },
              "instead": {
                "hsts": "one_year_or_more"
              }
            }
          ],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "encryption_in_transit",
            "server_certificate"
          ],
          "answers": {
            "encryption_in_transit": {
              "true": [
                "required"
              ],
              "false": [
                "none"
              ]
            },
            "server_certificate": {
              "true": [
                "trusted_ca",
                "pinned"
              ],
              "false": [
                "not_validated"
              ]
            }
          },
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange",
            "Certificate Enrollment",
            "Database Query",
            "Deployment & Update Flow",
            "File Share Access",
            "HTTP/S Request",
            "Inter-Broker Replication",
            "Internal Service Communication",
            "LDAP / Directory Access",
            "Log & Telemetry Collection",
            "Mail Relay",
            "Mail Submission",
            "Message Publish/Consume",
            "Metrics Scrape",
            "Secret Retrieval",
            "Secure Remote Access"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "bypassed_when": [
            {
              "answers": {
                "min_version": [
                  "below_tls1_2",
                  "tls1_2",
                  "other_current",
                  "other_legacy",
                  "unknown"
                ],
                "cipher_policy": [
                  "null_or_anonymous_accepted"
                ]
              },
              "instead": {
                "cipher_policy": "strong_only"
              }
            },
            {
              "answers": {
                "min_version": [
                  "other_legacy"
                ]
              },
              "instead": {
                "min_version": "other_current"
              }
            },
            {
              "answers": {
                "hsts": [
                  "shorter",
                  "none"
                ]
              },
              "instead": {
                "hsts": "one_year_or_more"
              }
            }
          ],
          "techniques": [],
          "strength": "removes"
        },
        {
          "attributes": [
            "encryption_in_transit",
            "mutual_tls"
          ],
          "answers": {
            "encryption_in_transit": {
              "true": [
                "required"
              ],
              "false": [
                "none"
              ]
            },
            "mutual_tls": {
              "true": [
                "required"
              ],
              "false": [
                "no"
              ]
            }
          },
          "read_from": "flow",
          "classes": [
            "API Call",
            "Authentication Exchange",
            "Certificate Enrollment",
            "Database Query",
            "Deployment & Update Flow",
            "File Share Access",
            "HTTP/S Request",
            "Inter-Broker Replication",
            "Internal Service Communication",
            "LDAP / Directory Access",
            "Log & Telemetry Collection",
            "Mail Relay",
            "Mail Submission",
            "Message Publish/Consume",
            "Metrics Scrape",
            "Secret Retrieval",
            "Secure Remote Access"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "bypassed_when": [
            {
              "answers": {
                "min_version": [
                  "below_tls1_2",
                  "tls1_2",
                  "other_current",
                  "other_legacy",
                  "unknown"
                ],
                "cipher_policy": [
                  "null_or_anonymous_accepted"
                ]
              },
              "instead": {
                "cipher_policy": "strong_only"
              }
            },
            {
              "answers": {
                "min_version": [
                  "other_legacy"
                ]
              },
              "instead": {
                "min_version": "other_current"
              }
            },
            {
              "answers": {
                "hsts": [
                  "shorter",
                  "none"
                ]
              },
              "instead": {
                "hsts": "one_year_or_more"
              }
            }
          ],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "east_west_within_segment_restricted"
          ],
          "read_from": "foothold_ancestor",
          "classes": [
            "Network Segment"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [
        {
          "control_classes": [
            "Encryption in Transit"
          ],
          "attributes_true": [
            "tls_only_transport",
            "service_to_service_mtls_enforced"
          ],
          "credential_item_classes": [],
          "supports": "flow",
          "strength": "lowers",
          "techniques": []
        },
        {
          "control_classes": [
            "Encryption in Transit"
          ],
          "attributes_true": [],
          "credential_item_classes": [],
          "supports": "flow",
          "strength": "lowers",
          "techniques": []
        }
      ],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "admin",
        "granted_privilege": "user"
      },
      "tier_cap": "medium",
      "provenance": "ATT&CK v19 T1040 Network Sniffing and T1557 Adversary-in-the-Middle: a credential crossing the flow is read or intercepted next to it and used where it is accepted.",
      "emitters": [
        "dethernety-general/component/file-storage-shared-volume/policies.rego:125"
      ]
    },
    {
      "id": "host-escape/he-1",
      "edge_kind": "host-escape",
      "techniques": [
        "T1611"
      ],
      "anchors": [
        {
          "kind": "securityBoundary",
          "classes": [
            "Container"
          ]
        }
      ],
      "exposed_role": "source",
      "peer_relation": "same-host-outside-container",
      "reached_types": [
        "PROCESS",
        "STORE"
      ],
      "foothold_types": [
        "PROCESS"
      ],
      "managed_foothold": "low",
      "path": {
        "default": "T1611",
        "from_cited": [],
        "by_item_class": []
      },
      "attribute_breakers": [
        {
          "attributes": [
            "container_privileged_mode_disabled",
            "container_capabilities_dropped_to_minimal",
            "container_host_namespaces_not_shared",
            "container_no_sensitive_host_mounts"
          ],
          "read_from": "anchor",
          "classes": [
            "Container"
          ],
          "polarity": "true_breaks",
          "high_when": "any_false",
          "own_condition": [
            {
              "class": "Container",
              "exposure": "Host namespace sharing & sensitive host bind-mounts"
            },
            {
              "class": "Container",
              "exposure": "Privileged mode / excessive capabilities"
            }
          ],
          "clears": [
            {
              "class": "Container",
              "exposure": "Host namespace sharing & sensitive host bind-mounts"
            },
            {
              "class": "Container",
              "exposure": "Privileged mode / excessive capabilities"
            }
          ],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "container_seccomp_and_mac_profile_enforced",
            "container_no_new_privileges_and_nonroot"
          ],
          "read_from": "anchor",
          "classes": [
            "Container"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Container",
              "exposure": "Weak kernel-sharing confinement"
            }
          ],
          "clears": [
            {
              "class": "Container",
              "exposure": "Weak kernel-sharing confinement"
            }
          ],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "container_runtime_patch_current"
          ],
          "read_from": "anchor",
          "classes": [
            "Container"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [
            {
              "class": "Container",
              "exposure": "Unpatched container runtime"
            }
          ],
          "clears": [
            {
              "class": "Container",
              "exposure": "Unpatched container runtime"
            }
          ],
          "techniques": [],
          "strength": "lowers"
        },
        {
          "attributes": [
            "mandatory_access_control_enforcing",
            "unprivileged_user_namespaces_restricted",
            "host_patch_level_current"
          ],
          "read_from": "anchor_ancestor",
          "classes": [
            "Operating System / Host"
          ],
          "polarity": "true_breaks",
          "high_when": "ignored",
          "own_condition": [],
          "clears": [],
          "techniques": [],
          "strength": "lowers"
        }
      ],
      "control_breakers": [],
      "defaults": {
        "required_capability": "targeted",
        "required_privilege": "admin",
        "granted_privilege": "system"
      },
      "tier_cap": "high",
      "provenance": "ATT&CK v19 T1611 Escape to Host: from code in the container to the host and the other components on it (mitigations M1048, M1038, M1026, M1051).",
      "emitters": [
        "dethernety-general/securityBoundary/container/policies.rego:5",
        "dethernety-general/securityBoundary/container/policies.rego:35",
        "dethernety-general/securityBoundary/container/policies.rego:65",
        "dethernety-general/securityBoundary/container/policies.rego:101"
      ]
    }
  ]
};
