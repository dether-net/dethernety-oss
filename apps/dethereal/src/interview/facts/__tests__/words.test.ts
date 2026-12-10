import { describe, expect, it } from 'vitest'
import { looksLikeSecret, NAME_MAX, ownerRefusal, wordsRefusal, WORDS_MAX } from '../words.js'

describe('the person\'s words', () => {
  it('take a plain statement in any language, and a long plain word', () => {
    for (const w of ['staff sign in through Entra', 'a személyzet Entrán keresztül jelentkezik be', 'Datenbankverschlüsselungsschlüsselverwaltung', 'TLS 1.3 only']) {
      expect(wordsRefusal(w), w).toBeNull()
    }
  })

  it('refuse empty, over-long or control-character text', () => {
    expect(wordsRefusal('')).toBe('words_invalid')
    expect(wordsRefusal('   ')).toBe('words_invalid')
    expect(wordsRefusal(3)).toBe('words_invalid')
    expect(wordsRefusal('w'.repeat(WORDS_MAX + 1))).toBe('words_invalid')
    expect(wordsRefusal(`a${String.fromCodePoint(0x200b)}b`)).toBe('words_invalid')
    expect(wordsRefusal('line\nbreak')).toBe('words_invalid')
  })

  it('refuse the shapes of a credential', () => {
    for (const w of ['AKIA1234567890ABCDEFGH', 'token=abc', 'Password: hunter2', 'api_key = x', 'key=value', `-----BEGIN ${'PRIVATE'} KEY-----`, 'ghp_aB3dE6gH9jK2mN5pQ8rS1tU4']) {
      expect(looksLikeSecret(w), w).toBe(true)
      expect(wordsRefusal(w), w).toBe('words_look_like_a_secret')
    }
    expect(looksLikeSecret('the key: rotated yearly')).toBe(false)
    for (const w of ['the root password is Tr0ub4dor&3', 'postgres://app:supersecretpass@db/app', ['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_'), 'a'.repeat(10) + '0123456789abcdef0123']) {
      expect(looksLikeSecret(w), w).toBe(true)
    }
  })

  it('take ordinary statements that name a credential or a cipher', () => {
    for (const w of ['token: expires after 15 minutes', 'secret: kept in Vault', 'the password is rotated every 90 days', 'only ECDHE-RSA-AES256-GCM-SHA384 is allowed',
      'TLS_AES_256_GCM_SHA384 only', 'staff sign in at https://login.microsoftonline.com/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0/oauth2']) {
      expect(wordsRefusal(w), w).toBeNull()
    }
  })

  it('refuse an address in any words', () => {
    expect(wordsRefusal('ask ann@example.org about it')).toBe('words_invalid')
  })

  it('take a role or a unit as the owner, never an address', () => {
    expect(ownerRefusal('group IT')).toBeNull()
    expect(ownerRefusal('ann@example.org')).toBe('words_invalid')
    expect(ownerRefusal('x'.repeat(NAME_MAX + 1))).toBe('words_invalid')
  })
})
