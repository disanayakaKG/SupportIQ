import { DocumentExtractionService } from './document-extraction.service';
import { TextCleaningService } from './text-cleaning.service';

describe('DocumentExtractionService', () => {
  const extractor = new DocumentExtractionService(new TextCleaningService());
  it.each(['notes.txt', 'guide.md'])('extracts UTF-8 text from %s', async (name) => {
    await expect(extractor.extract(Buffer.from('# Café\r\n\r\nAnswer  here'), name)).resolves.toBe('# Café\n\nAnswer here');
  });
  it('returns empty content for an empty supported document', async () => {
    await expect(extractor.extract(Buffer.alloc(0), 'empty.md')).resolves.toBe('');
  });
  it('rejects unsupported formats and oversized files', async () => {
    await expect(extractor.extract(Buffer.from('x'), 'bad.exe')).rejects.toThrow('Only PDF, DOCX, TXT, and MD');
    await expect(extractor.extract(Buffer.alloc(4), 'large.txt', 3)).rejects.toThrow('size limit');
  });
  it('surfaces malformed DOCX/PDF parser failures to the worker', async () => {
    await expect(extractor.extract(Buffer.from('broken'), 'bad.pdf')).rejects.toBeDefined();
    await expect(extractor.extract(Buffer.from('broken'), 'bad.docx')).rejects.toBeDefined();
  });
});
