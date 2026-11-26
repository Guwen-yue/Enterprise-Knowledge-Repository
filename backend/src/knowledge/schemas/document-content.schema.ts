import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DocumentContentDocument = HydratedDocument<DocumentContent>;

/** 沿用原 Mongo 初始化约定：_id ↔ kh_document.content_id。 */
@Schema({ collection: 'document_content', timestamps: true })
export class DocumentContent {
  @Prop({ required: true, unique: true, index: true })
  documentId: string;

  @Prop({ required: true })
  content: string;

  @Prop({ default: false, index: true })
  deleted: boolean;

  @Prop({ default: 1 })
  version: number;
}

export const DocumentContentSchema = SchemaFactory.createForClass(DocumentContent);
