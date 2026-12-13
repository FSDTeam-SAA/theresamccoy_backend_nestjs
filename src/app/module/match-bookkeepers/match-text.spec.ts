import { scoreMatch } from './match-bookkeepers.service';
import {
  listsOverlap,
  meaningfulTokens,
  softwareMatches,
  usesSoftware,
  valuesMatch,
  workArrangementMatches,
} from './match-text';

describe('match-text', () => {
  describe('engagement / support type', () => {
    it('does not match Full-time with Part-time (shared word "time")', () => {
      expect(valuesMatch('Full-time', 'Part-time')).toBe(false);
      expect(valuesMatch('Full time', 'Part time')).toBe(false);
    });

    it('matches the same type across spellings', () => {
      expect(valuesMatch('Full-time', 'Full-time')).toBe(true);
      expect(valuesMatch('Project-based', 'Project based')).toBe(true);
    });

    it('does not match Project-based with Part-time', () => {
      expect(valuesMatch('Project-based', 'Part-time')).toBe(false);
    });
  });

  describe('industries (owner list vs bookkeeper list)', () => {
    // Bookkeeper industries are stored as one ", "-joined string.
    const bookkeeper =
      'Restaurant & food service, Real estate & property mgmt, Nonprofit organizations, Retail & e-commerce';

    it.each([
      'Restaurant / Hospitality',
      'Real Estate',
      'Nonprofit',
      'Non-profit',
      'Retail',
      'E-commerce',
    ])('matches %s', (industry) => {
      expect(listsOverlap([industry], [bookkeeper])).toBe(true);
    });

    it.each(['Construction', 'Healthcare', 'Other'])(
      'does not match %s',
      (industry) => {
        expect(listsOverlap([industry], [bookkeeper])).toBe(false);
      },
    );
  });

  describe('services', () => {
    const skills = [
      'Accounts payable (A/P)',
      'Payroll processing',
      'Catch-up / cleanup bookkeeping',
    ];

    it('matches AP / AR with Accounts payable (A/P)', () => {
      expect(listsOverlap(['AP / AR management'], skills)).toBe(true);
    });

    it('matches Payroll and catch-up work', () => {
      expect(listsOverlap(['Payroll'], skills)).toBe(true);
      expect(listsOverlap(['Catch-up / cleanup work'], skills)).toBe(true);
    });

    it('ignores generic words like "bookkeeping" and "support"', () => {
      expect(
        listsOverlap(['Monthly bookkeeping', 'Audit Support'], skills),
      ).toBe(false);
      expect(meaningfulTokens('Not sure — need guidance').size).toBe(0);
    });

    it('splits specialty tracks stored with "; "', () => {
      expect(
        listsOverlap(
          ['Financial reporting'],
          ['AI tools; Financial reporting track: Statement prep & analysis'],
        ),
      ).toBe(true);
    });
  });

  describe('work arrangement', () => {
    it.each([
      ['Virtual preferred', 'Remote', true],
      ['Virtual preferred', 'On-site', false],
      ['Onsite preferred', 'On-site', true],
      ['Onsite preferred', 'Hybrid', true],
      ['Onsite preferred', 'Remote', false],
      ['Hybrid', 'Hybrid', true],
      ['Hybrid', 'Remote', false],
      ['No preference', 'Remote', true],
      ['No preference', '', false],
    ])('%s vs %s → %s', (wanted, offered, expected) => {
      expect(workArrangementMatches(wanted, offered)).toBe(expected);
    });
  });

  describe('software', () => {
    it('treats "Not used" and "None" as not using the tool', () => {
      expect(usesSoftware('Not used')).toBe(false);
      expect(usesSoftware('None')).toBe(false);
      expect(usesSoftware('Advanced')).toBe(true);
    });

    it('matches QuickBooks Online only on the online field', () => {
      expect(
        softwareMatches('QuickBooks Online', { quiceBooksOnline: 'Expert' }),
      ).toBe(true);
      expect(
        softwareMatches('QuickBooks Online', { quickBooksDesktop: 'Expert' }),
      ).toBe(false);
      expect(
        softwareMatches('QuickBooks Online', { quiceBooksOnline: 'Not used' }),
      ).toBe(false);
    });

    it('matches spreadsheets and Xero', () => {
      expect(
        softwareMatches('Excel / Spreadsheets', {
          excelSheets: 'Intermediate',
        }),
      ).toBe(true);
      expect(softwareMatches('Xero', { xero: 'Beginner' })).toBe(true);
      expect(softwareMatches('Xero', { freshBooks: 'Expert' })).toBe(false);
    });
  });

  describe('scoreMatch', () => {
    const business = {
      industry: 'Retail',
      servicesYouAreLookingFor: ['Payroll'],
      engagementTypes: ['Financial Reporting'],
      currentSystem: 'QuickBooks Online',
      onsiteOrVirtual: 'Virtual preferred',
      supportType: 'Full-time',
    };

    it('scores every criterion for a perfect candidate', () => {
      const profile = {
        industryExperience: 'Retail & e-commerce',
        bookkeepingselect: ['Payroll processing'],
        specialyTrackInterest: '',
        quiceBooksOnline: 'Advanced',
        workArrangement: 'Remote',
        engagmentType: 'Full-time',
      };
      const result = scoreMatch(business, profile, profile);
      expect(result.matchScore).toBe(100);
    });

    it('gives no engagement-type points to a part-time bookkeeper for a full-time role', () => {
      const profile = {
        engagmentType: 'Part-time',
        workArrangement: 'On-site',
      };
      const result = scoreMatch(business, profile, profile);
      expect(result.matchedOn).not.toContain('Engagement type');
      expect(result.matchScore).toBe(0);
    });
  });
});
