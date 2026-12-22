import { KnowledgeVectorStoreService } from './knowledge-vector-store.service';

const vector = Array.from({ length: 384 }, (_, index) => index / 384);

describe('KnowledgeVectorStoreService local vectors', () => {
  let executeRaw: jest.Mock;
  let service: KnowledgeVectorStoreService;
  beforeEach(() => {
    executeRaw = jest.fn().mockResolvedValue(1);
    const prisma = { $transaction: jest.fn((callback) => callback({ $executeRaw: executeRaw })), $queryRaw: jest.fn().mockResolvedValue([]) };
    service = new KnowledgeVectorStoreService(prisma as any);
  });

  it('replaces chunks transactionally in the 384-dimensional local column', async () => {
    await service.replaceDocumentChunks('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', [{ articleId: null, index: 0, content: 'chunk', characterCount: 5, tokenCount: 1, checksum: 'a'.repeat(64), embedding: vector }]);
    expect(executeRaw).toHaveBeenCalledTimes(2);
    const insert = executeRaw.mock.calls[1][0];
    expect(insert.strings.join('?')).toContain('embedding_local');
    expect(insert.strings.join('?')).toContain('organization_id');
  });

  it('rejects invalid vectors before insertion or search', async () => {
    await expect(service.replaceDocumentChunks('org', 'doc', [{ articleId: null, index: 0, content: 'chunk', characterCount: 5, tokenCount: 1, checksum: 'sum', embedding: [1] }])).rejects.toThrow('exactly 384');
    expect(executeRaw).toHaveBeenCalledTimes(1); // transaction delete rolls back with the validation error
    expect(() => service.search('org', [1], 5, 0.35, false)).toThrow('exactly 384');
  });

  it('filters and ranks by the local vector using cosine distance', async () => {
    const prisma = (service as any).prisma;
    await service.search('11111111-1111-4111-8111-111111111111', vector, 5, 0.35, false);
    const query = prisma.$queryRaw.mock.calls[0][0];
    const sql = query.strings.join('?');
    expect(sql).toContain('embedding_local');
    expect(sql).toContain('<=>');
    expect(sql).toContain('organization_id');
  });
});
