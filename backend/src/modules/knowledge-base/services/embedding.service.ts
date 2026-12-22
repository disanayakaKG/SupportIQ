import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const EXPECTED_DIMENSIONS = 384;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;

@Injectable()
export class EmbeddingService {
  readonly model: string;
  readonly dimensions: number;
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    const provider = config.get<string>('EMBEDDING_PROVIDER') || 'ollama';
    if (provider !== 'ollama') {
      throw new ServiceUnavailableException('Only the local Ollama embedding provider is supported. Set EMBEDDING_PROVIDER=ollama.');
    }
    this.model = config.get<string>('OLLAMA_EMBEDDING_MODEL') || 'all-minilm';
    this.dimensions = Number(config.get<string>('EMBEDDING_DIMENSIONS') || EXPECTED_DIMENSIONS);
    this.baseUrl = (config.get<string>('OLLAMA_BASE_URL') || 'http://localhost:11434').replace(/\/$/, '');
    let endpoint: URL;
    try { endpoint = new URL(this.baseUrl); }
    catch { throw new ServiceUnavailableException('OLLAMA_BASE_URL must point to the local Ollama service.'); }
    const localHost = endpoint.hostname === 'localhost' || endpoint.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(endpoint.hostname);
    if (!localHost || endpoint.protocol !== 'http:' || endpoint.username || endpoint.password) {
      throw new ServiceUnavailableException('OLLAMA_BASE_URL must use local loopback HTTP; external embedding endpoints are not allowed.');
    }
    if (this.dimensions !== EXPECTED_DIMENSIONS) {
      throw new ServiceUnavailableException(`Ollama model ${this.model} must use ${EXPECTED_DIMENSIONS} dimensions to match local vector storage.`);
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!texts.length) return [];
    if (texts.some((text) => !text.trim())) throw new Error('Embedding input must not contain empty text');

    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(`${this.baseUrl}/api/embed`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: this.model, input: texts }),
          signal: controller.signal,
        });
        if (response.status === 404) {
          throw new ServiceUnavailableException(`Ollama model or endpoint is unavailable. Pull ${this.model} and verify ${this.baseUrl}/api/embed.`);
        }
        if (!response.ok) {
          const retryable = response.status >= 500 || response.status === 429;
          const error = new Error(`Ollama embedding request failed with HTTP ${response.status}`);
          if (!retryable || attempt === MAX_ATTEMPTS) throw new ServiceUnavailableException(error.message);
          lastError = error;
          continue;
        }
        const payload: unknown = await response.json();
        const embeddings = this.readEmbeddings(payload, texts.length);
        for (const vector of embeddings) {
          if (vector.length !== this.dimensions || vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
            throw new ServiceUnavailableException(`Ollama returned an invalid embedding; expected ${this.dimensions} finite numbers.`);
          }
        }
        return embeddings;
      } catch (error) {
        if (error instanceof ServiceUnavailableException) throw error;
        lastError = error;
        if (attempt === MAX_ATTEMPTS) {
          const reason = error instanceof Error && error.name === 'AbortError' ? 'timed out' : 'is unavailable';
          throw new ServiceUnavailableException(`Local Ollama embedding service ${reason} at ${this.baseUrl}. Start Ollama and verify the ${this.model} model.`);
        }
      } finally {
        clearTimeout(timeout);
      }
    }
    throw new ServiceUnavailableException(`Local Ollama embedding service is unavailable at ${this.baseUrl}: ${String(lastError)}`);
  }

  private readEmbeddings(payload: unknown, inputCount: number): number[][] {
    if (!payload || typeof payload !== 'object' || !('embeddings' in payload)) {
      throw new ServiceUnavailableException('Ollama returned a malformed embedding response.');
    }
    const embeddings = (payload as { embeddings: unknown }).embeddings;
    if (!Array.isArray(embeddings) || embeddings.length !== inputCount || embeddings.some((vector) => !Array.isArray(vector))) {
      throw new ServiceUnavailableException('Ollama returned an unexpected number of embeddings.');
    }
    return embeddings as number[][];
  }
}
