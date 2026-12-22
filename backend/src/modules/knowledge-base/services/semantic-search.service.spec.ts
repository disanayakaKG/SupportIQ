import { OrganizationRole } from '../../../generated/prisma/enums';
import { DEFAULT_MINIMUM_SIMILARITY, SemanticSearchService } from './semantic-search.service';

describe('SemanticSearchService local query embedding', () => {
  it('embeds the query through the shared local service and keeps organization scope', async () => {
    const vector = Array.from({ length: 384 }, () => 0.1);
    const embeddings = { embed: jest.fn().mockResolvedValue([vector]), model: 'all-minilm', dimensions: 384 };
    const vectors = { search: jest.fn().mockResolvedValue([]) };
    const service = new SemanticSearchService(embeddings as any, vectors as any);
    const actor = { id: 'user', email: 'agent@example.com', organizationId: 'org-1', role: OrganizationRole.AGENT, sessionId: 'session' };
    await service.search(actor, { query: '  reset a password  ', topK: 5 });
    expect(embeddings.embed).toHaveBeenCalledWith(['reset a password']);
    expect(vectors.search).toHaveBeenCalledWith('org-1', vector, 5, 0.30, false);
    expect(DEFAULT_MINIMUM_SIMILARITY).toBe(0.30);
  });

  it.each([{ similarity: 0.7121, included: true }, { similarity: 0.3107, included: true }, { similarity: 0.016, included: false }])('uses the evidence threshold for similarity $similarity', async ({ similarity, included }) => {
    const vector = Array.from({ length: 384 }, () => 0.1);
    const embeddings = { embed: jest.fn().mockResolvedValue([vector]) };
    const vectors = { search: jest.fn().mockImplementation(async (_org: string, _vector: number[], _topK: number, threshold: number) => similarity >= threshold ? [{ similarity }] : []) };
    const service = new SemanticSearchService(embeddings as any, vectors as any);
    const actor = { id: 'user', email: 'agent@example.com', organizationId: 'org-1', role: OrganizationRole.AGENT, sessionId: 'session' };
    const result = await service.search(actor, { query: 'test' });
    expect(result.totalResults > 0).toBe(included);
    expect(vectors.search).toHaveBeenCalledWith('org-1', vector, 5, 0.30, false);
  });
});
