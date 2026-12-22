import { TextCleaningService } from './text-cleaning.service';

describe('TextCleaningService', () => {
  const cleaner = new TextCleaningService();
  it('normalizes line endings and excessive whitespace while retaining paragraphs', () => {
    expect(cleaner.clean('  Title\r\n\r\n\r\n Text   with   spaces. \r\n')).toBe('Title\n\nText with spaces.');
  });
  it('preserves Unicode, punctuation, URLs, code-like content, and headings', () => {
    expect(cleaner.clean('# Café\n\nUse https://example.com/a?b=2 and `x_y()` — 123.')).toBe('# Café\n\nUse https://example.com/a?b=2 and `x_y()` — 123.');
  });
  it('removes control bytes without joining paragraph content', () => {
    expect(cleaner.clean('one\u0000\n\ntwo')).toBe('one\n\ntwo');
  });
});
