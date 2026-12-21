package _dt_built_in.exposures.held_rules_test_flow

# Test only. One rule on the flow's own answer.

_in_clear_def := {
    "name": "Test: payload sent in clear",
    "description": "Test only: the flow is recorded as not encrypted, so what it carries travels in clear.",
    "type": "weakness",
    "category": "Test",
    "score": 5.0,
    "attack_vector": "NETWORK"
}

exposures contains _in_clear_def if {
    input.test_encrypted == false
}
