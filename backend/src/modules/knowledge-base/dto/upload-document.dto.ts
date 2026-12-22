import { IsOptional, IsUUID } from 'class-validator';
export class UploadDocumentDto { @IsOptional() @IsUUID('all') articleId?: string; }
