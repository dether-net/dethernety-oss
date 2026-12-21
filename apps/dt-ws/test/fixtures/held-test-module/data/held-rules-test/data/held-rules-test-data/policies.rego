package _dt_built_in.exposures.held_rules_test_data

# Test only. Two held rules over one held copy of an item: the holder, the module's own judged link field and the item's
# secrecy. The field's "not_stored" answer never reaches them: the platform decides that such a copy has no finding.

_technique := {"STORE": "T1213", "PROCESS": "T1005", "BOUNDARY": "T1530"}

_readable_def(holder_type) := {
    "name": "Test: copy readable through the holder",
    "description": "Test only: the copy held here is kept in clear, so whoever reads the holder reads the item.",
    "type": "weakness",
    "category": "Test",
    "score": 6.5,
    "attack_vector": "NETWORK",
    "exploited_by": [{
        "label": "MitreAttackTechnique",
        "property": "attack_id",
        "value": _technique[holder_type],
        "attributes": {"justification": "Test only: reading the holder reads the copy."}
    }]
}

held_exposures contains _readable_def(input.holder.type) if {
    input.holding.heldtest.copy == "clear"
    input.item.secrecy_period != "not_secret"
    _technique[input.holder.type]
}

_unrecorded_def := {
    "name": "Test: copy state not recorded",
    "description": "Test only: how the copy held here is kept is not recorded, or not known.",
    "type": "weakness",
    "category": "Test",
    "score": 3.0,
    "attack_vector": "NETWORK"
}

held_exposures contains _unrecorded_def if {
    input.holding.heldtest.copy in {"unrecorded", "unknown"}
    input.item.secrecy_period != "not_secret"
}
