### Contradictory pairs

Whenever a field in this table is written, check that every pair describing one property agrees:

| Template field (boolean) | Floor field (string) | Agreement |
|---|---|---|
| `encrypted_at_rest`, `storage_encrypted` | `encryption_at_rest` | `false` ↔ `"none"`; `true` ↔ the observed algorithm, or `"encrypted (algorithm not observed)"` |
| `tls_enabled`, `ssl_enabled`, `https_only`, `flow_tls_encrypted`, `encryption_in_transit_enabled`, `data_tier_transit_encrypted`, `registry_pull_over_tls` | `encryption_in_transit` | `false` ↔ `"none"`; `true` ↔ the observed protocol and version, or `"TLS"` |
| `tls_only_transport`, `service_to_service_mtls_enforced` | `encryption_in_transit` | `true` ↔ the observed protocol, or `"TLS"`; `false` says nothing about it |
| `auth_required`, `authentication_enabled` | `authentication_type` | `false` ↔ `"none"`; `true` ↔ the observed mechanism |

A template field in this table counts only where the element's class asks it: never write one its class lacks to make a pair. On a data flow whose class asks `encryption_in_transit` as a choice (`none`, `optional`, `required`, `unknown`), the floor field takes the choice, not a protocol: `true` ↔ `required`, `false` ↔ `none`, and the observed version goes in the class's `min_version`.

Gate 3's C8 and the quality score read only the floor field. Whenever a template field in this table is written, from evidence or from an answer, and its floor field is `null`, write the floor field beside it in the same write, as the Agreement column says, from the same evidence or answer. A floor field that already holds a differing value is a divergence: write neither side. The evidence or the answer decides both fields. If neither settles them, both stay `null`, and the pair is a divergence too, put to whoever can decide it before any other open item. The validator reports a pair that disagrees as `contradictory_fields`, a value outside the class template's schema as `value_off_schema`, an `auth_failure_mode` on a flow without authentication as `auth_failure_mode_without_auth`, and a word mixing Latin letters with Cyrillic or Greek look-alikes as `mixed_script_value` (retype it in one script from what the source or the answer shows): settle each right after the write that caused it. The same holds for any other template field that restates a floor key.
