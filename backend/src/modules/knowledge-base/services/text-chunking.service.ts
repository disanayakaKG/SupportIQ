import { Injectable } from '@nestjs/common';
import { getEncoding } from 'js-tiktoken';
import { ConfigService } from '@nestjs/config';

export interface TextChunk { index: number; content: string; characterCount: number; tokenCount: number }

@Injectable()
export class TextChunkingService {
  constructor(private readonly config?: ConfigService) {}
  chunk(text: string, targetTokens = Number(this.config?.get<string>('RAG_CHUNK_TARGET_TOKENS') || 1000), overlapTokens = Number(this.config?.get<string>('RAG_CHUNK_OVERLAP_TOKENS') || 150)): TextChunk[] {
    const source = text.trim();
    if (!source) return [];
    const target = Math.max(100, Math.min(targetTokens, 4000));
    const overlap = Math.max(0, Math.min(overlapTokens, Math.floor(target / 2)));
    const encoder = getEncoding('cl100k_base');
    try {
      const paragraphs = source.split(/\n{2,}/).filter(Boolean);
      const chunks: TextChunk[] = [];
      let current: number[] = [];
      const emit = (tokens: number[]) => {
        const content = encoder.decode(tokens).trim();
        if (!content) return;
        chunks.push({ index: chunks.length, content, characterCount: content.length, tokenCount: tokens.length });
      };
      for (const paragraph of paragraphs) {
        const tokens = encoder.encode(paragraph);
        if (tokens.length <= target) {
          if (current.length && current.length + tokens.length + 2 <= target) current.push(...encoder.encode('\n\n'), ...tokens);
          else {
            if (current.length) emit(current);
            current = tokens.slice();
          }
          continue;
        }
        if (current.length) { emit(current); current = []; }
        for (let offset = 0; offset < tokens.length; offset += target - overlap) {
          emit(tokens.slice(offset, offset + target));
        }
      }
      if (current.length) emit(current);
      return chunks.filter((chunk, index) => index === 0 || chunk.content !== chunks[index - 1]?.content);
    } finally { /* js-tiktoken encoders do not allocate a native resource to release. */ }
  }
}
