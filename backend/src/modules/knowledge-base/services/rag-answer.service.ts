import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-request.interface';
import { SemanticSearchService } from './semantic-search.service';
import { LocalLlmService } from './local-llm.service';

@Injectable()
export class RagAnswerService {
  constructor(private readonly search: SemanticSearchService, private readonly llm: LocalLlmService) {}
  async answer(actor: AuthenticatedUser, question: string, topK?: number) {
    const clean = question.trim();
    if (!clean) throw new BadRequestException('Question must not be empty.');
    const found = await this.search.search(actor, { query: clean, topK });
    if (!found.results.length) return { question: clean, answer: 'The available Knowledge Base documents do not contain sufficient information to answer this question.', sources: [], totalSources: 0, model: this.llm.model };
    const maxChars = Number(this.llm['config'].get<string>('RAG_MAX_CONTEXT_CHARS') || 12000);
    let used = 0;
    const sources = found.results.map((r, i) => ({ reference: `S${i + 1}`, documentId: r.documentId, documentName: r.documentName, articleId: r.articleId, articleTitle: r.articleTitle, chunkIndex: r.chunkIndex, similarity: r.similarity, content: r.content })).filter(s => { if (used >= maxChars) return false; s.content = s.content.slice(0, maxChars-used); used += s.content.length; return true; });
    const context = sources.map(s => `[${s.reference}] ${s.documentName}${s.articleTitle ? ` — ${s.articleTitle}` : ''}, chunk ${s.chunkIndex}\n${s.content}`).join('\n\n');
    const answer = await this.llm.generate(clean, context);
    const valid = new Set(sources.map(s => `[${s.reference}]`));
    const safeAnswer = answer.replace(/\[S\d+\]/g, marker => valid.has(marker) ? marker : '');
    return { question: clean, answer: safeAnswer, sources: sources.map(({ content: _content, ...source }) => source), totalSources: sources.length, model: this.llm.model };
  }
}
