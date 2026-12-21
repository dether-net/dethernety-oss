/**
 * A data flow class's template with the shared connection block, as such a class ships it: one category marked as the
 * block, follow-ups shown by the answers before them, a control whose answer is the caller's own, and two warnings. Short
 * lists of answers, with the block's own keys and rules.
 */

const choice = (title: string, values: Record<string, string>) => ({
  type: 'string',
  title,
  enum: Object.keys(values),
  oneOf: Object.entries(values).map(([value, label]) => ({ const: value, title: label })),
})

const at = (key: string) => `#/properties/${key}`
const encrypted = { scope: at('encryption_in_transit'), schema: { enum: ['optional', 'required'] } }
const show = (...conditions: object[]) =>
  ({ effect: 'SHOW', condition: conditions.length === 1 ? conditions[0] : { type: 'AND', conditions } })
const control = (key: string, more: object = {}) => ({ type: 'Control', scope: at(key), ...more })

export const connectionSchema = {
  type: 'object',
  properties: {
    encryption_in_transit: choice('Encryption in transit', { none: 'None', optional: 'Optional (plaintext still accepted)', required: 'Required', unknown: 'Unknown' }),
    min_version: choice('Minimum version', { below_tls1_2: 'Below TLS 1.2', tls1_2: 'TLS 1.2', tls1_3: 'TLS 1.3', unknown: 'Unknown' }),
    key_exchange: choice('Key exchange', { classical_static: 'Static RSA', classical_ephemeral: 'Ephemeral (ECDHE)', post_quantum: 'Post-quantum or hybrid', unknown: 'Unknown' }),
    server_certificate: choice('Server certificate', { trusted_ca: 'Trusted CA (public or your own)', not_validated: 'Self-signed or not validated', unknown: 'Unknown' }),
    cipher_policy: choice('Ciphers', { strong_only: 'Strong only', weak_accepted: 'Weak accepted', unknown: 'Unknown' }),
    path_logged: { type: 'boolean', title: 'Path logged' },
  },
}

export const connectionCategory = {
  type: 'Category',
  label: 'Connection encryption',
  options: { block: 'connection' },
  elements: [
    { type: 'HorizontalLayout', elements: [control('encryption_in_transit'), control('min_version', { rule: show(encrypted) })] },
    {
      type: 'HorizontalLayout',
      elements: [
        control('key_exchange', { rule: show(encrypted) }),
        control('server_certificate', { options: { perCaller: true }, rule: show(encrypted) }),
      ],
    },
    {
      type: 'HorizontalLayout',
      elements: [control('cipher_policy', { rule: show(encrypted, { scope: at('min_version'), schema: { enum: ['below_tls1_2', 'tls1_2', 'unknown'] } }) })],
    },
    {
      type: 'Label',
      text: 'Post-quantum needs TLS 1.3: check the minimum version.',
      rule: show(encrypted, { scope: at('key_exchange'), schema: { const: 'post_quantum' } }, { scope: at('min_version'), schema: { enum: ['below_tls1_2', 'tls1_2'] } }),
    },
  ],
}

/** A whole class: the block first, then a category of its own. */
export const connectionClass = (id = 'fc1', name = 'API call') => ({
  id,
  name,
  template: {
    schema: connectionSchema,
    uischema: {
      type: 'Categorization',
      elements: [connectionCategory, { type: 'Category', label: 'Logging', elements: [control('path_logged')] }],
    },
  },
})
