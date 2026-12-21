import { sanitiseExposureAttrs } from './finding-attrs';

describe('sanitiseExposureAttrs', () => {
  it('forwards the key of the question that caused the finding', () => {
    const attrs = sanitiseExposureAttrs({
      name: 'Cleartext transport',
      type: 'weakness',
      category: 'network',
      score: 5,
      questionKey: 'dtx_general_encryption_at_rest',
    });
    expect(attrs).toEqual({ name: 'Cleartext transport', type: 'weakness', category: 'network', score: 5, questionKey: 'dtx_general_encryption_at_rest' });
  });

  it('clears the question key when the finding names none, or one of another shape, and leaves other absent attributes out', () => {
    for (const questionKey of [undefined, null, 5, 'tls version', `a${'b'.repeat(128)}`, { k: 'x' }]) {
      const attrs = sanitiseExposureAttrs({ name: 'X', type: 't', category: 'c', questionKey } as any);
      expect([questionKey, attrs]).toEqual([questionKey, { name: 'X', type: 't', category: 'c', questionKey: null }]);
      expect('description' in attrs).toBe(false);
    }
  });

  it('never forwards the held marking or an about-list a module might try to set, in any spelling', () => {
    const attrs = sanitiseExposureAttrs({
      name: 'Readable copy',
      type: 'weakness',
      category: 'data',
      heldData: true,
      aboutDataIds: ['d-1'],
      aboutDataCount: 1,
      aboutCarriedData: true,
      about_carried_data: true,
      question_key: 'dtx_general_x',
    } as any);
    expect(attrs).toEqual({ name: 'Readable copy', type: 'weakness', category: 'data', questionKey: null });
  });
});
