import { validateRefIdPrefix } from '../shared/risk-register/input';
import {
  currentMarks,
  deriveDefaultPrefix,
  markedSequence,
  marksAfterMint,
  mintRefIdFrom,
  nextRefIdSequence,
  prevailingPrefix,
  yymmdd,
} from '../shared/risk-register/ref-id';

describe('refId minting helpers', () => {
  const day = '260717';

  describe('nextRefIdSequence: max(n)+1 over same-prefix, same-day siblings', () => {
    it('an empty register starts at 1', () => {
      expect(nextRefIdSequence([], 'DT', day)).toBe(1);
    });
    it('is max(n)+1, so a gap does not lower it', () => {
      expect(nextRefIdSequence(['DT-260717-2'], 'DT', day)).toBe(3);
      expect(nextRefIdSequence(['DT-260717-1', 'DT-260717-2', 'DT-260717-3'], 'DT', day)).toBe(4);
    });
    it('ignores a different prefix or a different day', () => {
      expect(nextRefIdSequence(['RISK-260717-9', 'DT-260716-9'], 'DT', day)).toBe(1);
    });
    it('skips a sibling whose remainder is not a pure integer', () => {
      expect(nextRefIdSequence(['DT-260717-abc', 'DT-260717-2x'], 'DT', day)).toBe(1);
    });
    it('does not over-collect a sibling minted under a longer prefix sharing the text', () => {
      expect(nextRefIdSequence(['X-260717-260718-1'], 'X', day)).toBe(1);
    });
    it('ignores a sequence wider than 6 digits', () => {
      expect(nextRefIdSequence(['DT-260717-9999999'], 'DT', day)).toBe(1);
      expect(nextRefIdSequence(['DT-260717-999999'], 'DT', day)).toBe(1000000);
    });
    it('never re-issues a handle the width guard hides', () => {
      expect(nextRefIdSequence(['DT-260717-999999', 'DT-260717-1000000'], 'DT', day)).toBe(1000001);
      expect(nextRefIdSequence(['DT-260717-999999', 'DT-260717-1000000', 'DT-260717-1000001'], 'DT', day)).toBe(1000002);
    });
  });

  describe('prevailingPrefix: the most recent canonical prefix', () => {
    it('is null for an empty register or an all-non-canonical one', () => {
      expect(prevailingPrefix([])).toBeNull();
      expect(prevailingPrefix(['RISK-42', 'just-a-handle', 'DT-'])).toBeNull();
    });
    it('returns the first canonical prefix of a most-recent-first array', () => {
      expect(prevailingPrefix(['edited-handle', 'RISK-260717-3', 'DT-260716-1'])).toBe('RISK');
    });
    it('parses a multi-segment prefix', () => {
      expect(prevailingPrefix(['DT-CS-260717-2'])).toBe('DT-CS');
    });
  });

  describe('deriveDefaultPrefix: the last-resort default', () => {
    it('builds DT and initials from a name, always a valid prefix', () => {
      expect(deriveDefaultPrefix('Cloud Shop')).toBe('DT-CS');
      for (const name of ['Cloud Shop', 'API Gateway Service', 'CloudShop']) {
        const p = deriveDefaultPrefix(name);
        expect(p.startsWith('DT')).toBe(true);
        expect(() => validateRefIdPrefix(p)).not.toThrow();
      }
    });
    it('falls back to a valid DT for degenerate names', () => {
      expect(deriveDefaultPrefix('')).toBe('DT');
      expect(deriveDefaultPrefix('!!!')).toBe('DT');
      for (const name of ['', '   ', '!!!', 'x'.repeat(200), null as unknown as string, undefined as unknown as string]) {
        const p = deriveDefaultPrefix(name);
        expect(p.length).toBeGreaterThan(0);
        expect(() => validateRefIdPrefix(p)).not.toThrow();
      }
    });
  });

  describe('mintRefIdFrom', () => {
    const iso = '2026-07-17T10:00:00.000Z';

    it('takes the day from the UTC timestamp', () => {
      expect(yymmdd(iso)).toBe('260717');
    });
    it('a hint wins', () => {
      expect(mintRefIdFrom('Cloud Shop', [{ refId: 'RISK-260717-1', createdAt: 'a' }], 'GRC', iso, [])).toBe('GRC-260717-1');
    });
    it('else the newest canonical prefix, by createdAt', () => {
      const rows = [
        { refId: 'OLD-260717-4', createdAt: '2026-07-17T09:00:00.000Z' },
        { refId: 'NEW-260716-2', createdAt: '2026-07-17T09:30:00.000Z' },
        { refId: null, createdAt: '2026-07-17T09:45:00.000Z' },
      ];
      expect(mintRefIdFrom('Cloud Shop', rows, null, iso, [])).toBe('NEW-260717-1');
    });
    it('a prevailing prefix that is not a valid prefix gives way to the default', () => {
      expect(mintRefIdFrom('Cloud Shop', [{ refId: 'we!rd-260717-5', createdAt: 'a' }], null, iso, [])).toBe('DT-CS-260717-1');
    });
    it('an empty register takes the default from the model name', () => {
      expect(mintRefIdFrom('Cloud Shop', [], null, iso, null)).toBe('DT-CS-260717-1');
    });
    it("never mints a deleted risk's refId again: the day's mark counts as if it were live", () => {
      const live = [{ refId: 'DT-CS-260717-1', createdAt: 'a' }];
      expect(mintRefIdFrom('Cloud Shop', live, null, iso, [])).toBe('DT-CS-260717-2');
      expect(mintRefIdFrom('Cloud Shop', live, null, iso, ['DT-CS-260717-3'])).toBe('DT-CS-260717-4');
      // Every risk of the day gone: the mark alone carries the sequence on.
      expect(mintRefIdFrom('Cloud Shop', [], null, iso, ['DT-CS-260717-3'])).toBe('DT-CS-260717-4');
      // A hinted prefix reads its own mark.
      expect(mintRefIdFrom('Cloud Shop', live, 'GRC', iso, ['GRC-260717-5', 'DT-CS-260717-3'])).toBe('GRC-260717-6');
    });
    it('a mark wider than six digits still counts: the width guard is for edited refIds, and only the mint writes a mark', () => {
      // A risk edited to …-999999 made the next mint …-1000000; that risk then deleted or edited away.
      expect(mintRefIdFrom('Cloud Shop', [], null, iso, ['DT-CS-260717-1000000'])).toBe('DT-CS-260717-1000001');
      // A live edited …-9999999 still cannot poison the mint.
      expect(mintRefIdFrom('Cloud Shop', [{ refId: 'DT-CS-260717-9999999', createdAt: 'a' }], null, iso, ['DT-CS-260717-2'])).toBe('DT-CS-260717-3');
    });
    it('the mint walks past a live handle above the mark', () => {
      const live = [{ refId: 'DT-CS-260717-4', createdAt: 'a' }];
      expect(mintRefIdFrom('Cloud Shop', live, null, iso, ['DT-CS-260717-3'])).toBe('DT-CS-260717-5');
    });
    it('a mark of another day, or a stored value that is not a list of canonical refIds, changes nothing', () => {
      const live = [{ refId: 'DT-CS-260717-1', createdAt: 'a' }];
      expect(mintRefIdFrom('Cloud Shop', live, null, iso, ['DT-CS-260716-9'])).toBe('DT-CS-260717-2');
      for (const marks of [null, undefined, 'DT-CS-260717-9', 7, [7, null, 'not-a-ref', { refId: 'DT-CS-260717-9' }]]) {
        expect(mintRefIdFrom('Cloud Shop', live, null, iso, marks)).toBe('DT-CS-260717-2');
      }
    });
  });

  describe('the high-water marks', () => {
    it('currentMarks keeps the canonical refIds of the day or later', () => {
      expect(currentMarks(['DT-260716-4', 'DT-260717-2', 'DT-260718-1', 'edited', 3], '260717')).toEqual(['DT-260717-2', 'DT-260718-1']);
      expect(currentMarks(null, '260717')).toEqual([]);
      expect(currentMarks('DT-260717-2', '260717')).toEqual([]);
    });
    it("markedSequence is the day's mark for the prefix, or 0", () => {
      const marks = ['DT-260717-3', 'DT-CS-260717-7', 'DT-260716-9', 'X-260717-260717-4'];
      expect(markedSequence(marks, 'DT', '260717')).toBe(3);
      expect(markedSequence(marks, 'DT-CS', '260717')).toBe(7);
      expect(markedSequence(marks, 'X-260717', '260717')).toBe(4);
      expect(markedSequence(marks, 'X', '260717')).toBe(0);
      expect(markedSequence(marks, 'GRC', '260717')).toBe(0);
      expect(markedSequence(null, 'DT', '260717')).toBe(0);
    });
    it('marksAfterMint replaces the mark of the same prefix and day, and keeps one mark per prefix', () => {
      expect(marksAfterMint(null, 'DT-260717-1')).toEqual(['DT-260717-1']);
      expect(marksAfterMint(['DT-260717-3', 'GRC-260717-2'], 'DT-260717-4')).toEqual(['GRC-260717-2', 'DT-260717-4']);
      // A multi-segment prefix is its own key: DT-CS is not DT.
      expect(marksAfterMint(['DT-260717-3', 'DT-CS-260717-1'], 'DT-CS-260717-2')).toEqual(['DT-260717-3', 'DT-CS-260717-2']);
      // Marks older than the day before drop out, so the list stays bounded; the day before's and a later day's stay.
      expect(marksAfterMint(['DT-260716-9', 'X-260715-1', 'DT-260718-2'], 'DT-260717-1')).toEqual(['DT-260716-9', 'DT-260718-2', 'DT-260717-1']);
      // The day before crosses month and year ends.
      expect(marksAfterMint(['DT-260228-5', 'DT-260227-1'], 'DT-260301-1')).toEqual(['DT-260228-5', 'DT-260301-1']);
      expect(marksAfterMint(['DT-251231-5', 'DT-251230-1'], 'DT-260101-1')).toEqual(['DT-251231-5', 'DT-260101-1']);
      // A value that is not a minted refId adds nothing.
      expect(marksAfterMint(['DT-260717-3'], 'edited')).toEqual(['DT-260717-3']);
    });
  });
});
