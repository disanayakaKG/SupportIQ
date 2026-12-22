import { ServiceUnavailableException } from '@nestjs/common';
import { EmbeddingService } from './embedding.service';

const config = (values: Record<string, string> = {}) => ({ get: (key: string) => values[key] }) as any;
const vector = Array.from({ length: 384 }, (_, index) => index / 384);
const response = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

describe('EmbeddingService (local Ollama)', () => {
  let fetchMock: jest.SpyInstance;
  beforeEach(() => { fetchMock = jest.spyOn(global, 'fetch'); });
  afterEach(() => { fetchMock.mockRestore(); jest.useRealTimers(); });

  it('uses the local /api/embed endpoint and validates a 384-dimensional result', async () => {
    fetchMock.mockResolvedValue(response({ embeddings: [vector] }));
    const service = new EmbeddingService(config());
    expect(await service.embed(['hello'])).toEqual([vector]);
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:11434/api/embed', expect.objectContaining({ method: 'POST', body: JSON.stringify({ model: 'all-minilm', input: ['hello'] }) }));
  });

  it('sends multiple inputs in one Ollama request', async () => {
    fetchMock.mockResolvedValue(response({ embeddings: [vector, vector] }));
    expect(await new EmbeddingService(config()).embed(['one', 'two'])).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects incorrect dimensions and non-finite values', async () => {
    fetchMock.mockResolvedValue(response({ embeddings: [[1, 2]] }));
    await expect(new EmbeddingService(config()).embed(['hello'])).rejects.toBeInstanceOf(ServiceUnavailableException);
    fetchMock.mockResolvedValue(response({ embeddings: [[...vector.slice(0, 383), Number.NaN]] }));
    await expect(new EmbeddingService(config()).embed(['hello'])).rejects.toThrow('384 finite numbers');
  });

  it('reports a missing model clearly without retrying or falling back', async () => {
    fetchMock.mockResolvedValue(response({}, 404));
    await expect(new EmbeddingService(config()).embed(['hello'])).rejects.toThrow('Pull all-minilm');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('bounds retries and reports an unavailable local service', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(new EmbeddingService(config()).embed(['hello'])).rejects.toThrow('Local Ollama embedding service is unavailable');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('times out and retries a stalled request a bounded number of times', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { const error = new Error('aborted'); error.name = 'AbortError'; reject(error); });
    }));
    const pending = expect(new EmbeddingService(config()).embed(['hello'])).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(90_000);
    await pending;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('rejects malformed responses', async () => {
    fetchMock.mockResolvedValue(response({ embedding: vector }));
    await expect(new EmbeddingService(config()).embed(['hello'])).rejects.toThrow('malformed embedding response');
  });

  it('returns an empty batch without a network request', async () => {
    expect(await new EmbeddingService(config()).embed([])).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not allow an external provider or a mismatched dimension setting', () => {
    expect(() => new EmbeddingService(config({ EMBEDDING_PROVIDER: 'openai' }))).toThrow('Only the local Ollama');
    expect(() => new EmbeddingService(config({ EMBEDDING_DIMENSIONS: '1536' }))).toThrow('384 dimensions');
    expect(() => new EmbeddingService(config({ OLLAMA_BASE_URL: 'https://api.example.com' }))).toThrow('external embedding endpoints are not allowed');
  });
});
