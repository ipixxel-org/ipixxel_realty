import { diffLeadData, leadValueText } from './lead-submission-diff.util';

describe('diffLeadData', () => {
  it('lists changed, added and removed fields', () => {
    expect(
      diffLeadData(
        { fullName: 'Rakesh', email: 'a@x.com', budget: '50L' },
        { fullName: 'Rakesh Nayak', email: 'a@x.com', interestedIn: '3BHK' },
      ),
    ).toEqual([
      { field: 'fullName', from: 'Rakesh', to: 'Rakesh Nayak' },
      { field: 'interestedIn', from: null, to: '3BHK' },
      { field: 'budget', from: '50L', to: null },
    ]);
  });

  it('ignores whitespace-only differences', () => {
    expect(diffLeadData({ fullName: 'Rakesh' }, { fullName: '  Rakesh ' })).toEqual([]);
  });

  it('skips tracking and plumbing keys', () => {
    expect(
      diffLeadData(
        { phone: '1', utm_source: 'fb', referrer: 'a', embedFormId: 'f1', gclid: 'x' },
        { phone: '1', utm_source: 'google', referrer: 'b', embedFormId: 'f2', utmCampaign: 'y' },
      ),
    ).toEqual([]);
  });

  it('treats a missing and an empty value as the same', () => {
    expect(diffLeadData({ city: '' }, {})).toEqual([]);
    expect(diffLeadData(null, { city: null })).toEqual([]);
  });
});

describe('leadValueText', () => {
  it('renders arrays, booleans and numbers as text', () => {
    expect(leadValueText(['2BHK', '', '3BHK'])).toBe('2BHK, 3BHK');
    expect(leadValueText(true)).toBe('Yes');
    expect(leadValueText(42)).toBe('42');
    expect(leadValueText([])).toBeNull();
  });
});
