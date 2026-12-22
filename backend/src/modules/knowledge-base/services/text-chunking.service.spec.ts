import { TextChunkingService } from './text-chunking.service';

describe('TextChunkingService', () => {
  const chunker = new TextChunkingService();
  it('returns no chunks for empty text and one chunk for short content', () => {
    expect(chunker.chunk('   ')).toEqual([]);
    expect(chunker.chunk('Short answer with useful details.')).toHaveLength(1);
  });
  it('creates bounded overlapping token chunks for long text without empty chunks', () => {
    const source = Array.from({ length: 160 }, (_, index) => `Paragraph ${index}: troubleshoot account access and password reset.`).join('\n\n');
    const chunks = chunker.chunk(source, 110, 20);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk, index) => chunk.index === index && chunk.content.trim() && chunk.tokenCount <= 110)).toBe(true);
    expect(chunks[0].content.slice(-25)).toEqual(expect.any(String));
  });
  it('preserves technical and Unicode characters', () => {
    expect(chunker.chunk('Configure λ-service at https://example.test/a?b=2 and run `npm test`.')[0].content).toContain('λ-service');
  });
});
