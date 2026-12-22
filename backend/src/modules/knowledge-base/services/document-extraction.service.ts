import { Injectable, UnsupportedMediaTypeException } from '@nestjs/common';
import { extname } from 'node:path';
import { PDFParse } from 'pdf-parse';
import * as mammoth from 'mammoth';
import { TextCleaningService } from './text-cleaning.service';

@Injectable()
export class DocumentExtractionService {
  constructor(private readonly cleaner: TextCleaningService) {}

  async extract(buffer: Buffer, originalName: string, maxBytes = 10 * 1024 * 1024): Promise<string> {
    if (!buffer.length) return '';
    if (buffer.length > maxBytes) throw new Error('Document exceeds the configured size limit');
    const extension = extname(originalName).toLowerCase();
    let text: string;
    if (extension === '.txt' || extension === '.md') text = buffer.toString('utf8');
    else if (extension === '.docx') {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value;
    } else if (extension === '.pdf') {
      const parser = new PDFParse({ data: buffer });
      try { text = (await parser.getText()).text; } finally { await parser.destroy(); }
    } else throw new UnsupportedMediaTypeException('Only PDF, DOCX, TXT, and MD documents are supported');
    return this.cleaner.clean(text);
  }
}
