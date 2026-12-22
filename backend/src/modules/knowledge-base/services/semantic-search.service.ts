import { BadRequestException, Injectable } from '@nestjs/common';
import { OrganizationRole } from '../../../generated/prisma/enums';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-request.interface';
import { EmbeddingService } from './embedding.service';
import { KnowledgeVectorStoreService } from './knowledge-vector-store.service';
import { SemanticSearchDto } from '../dto/semantic-search.dto';

export const DEFAULT_MINIMUM_SIMILARITY = 0.30;

@Injectable()
export class SemanticSearchService {
  constructor(private readonly embeddings: EmbeddingService, private readonly vectors: KnowledgeVectorStoreService) {}
  async search(actor: AuthenticatedUser, dto: SemanticSearchDto) {
    const query = dto.query.trim();
    if (!query) throw new BadRequestException('Search query must not be empty');
    const [vector] = await this.embeddings.embed([query]);
    const results = await this.vectors.search(actor.organizationId, vector, Math.min(dto.topK ?? 5, 20), DEFAULT_MINIMUM_SIMILARITY, actor.role !== OrganizationRole.AGENT);
    return { query, results, totalResults: results.length };
  }
}
