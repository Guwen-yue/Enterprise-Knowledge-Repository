import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DocumentContent } from './schemas/document-content.schema';

@Injectable()
export class DocumentContentService {
  constructor(
    @InjectModel(DocumentContent.name)
    private readonly contentModel: Model<DocumentContent>,
  ) {}

  async create(documentId: string, content: string) {
    const created = await this.contentModel.create({ documentId, content });
    return created._id.toString();
  }

  async get(documentId: string) {
    const record = await this.contentModel.findOne({ documentId, deleted: false }).lean();
    if (!record) {
      throw new NotFoundException('文档正文不存在');
    }
    return record;
  }

  async replace(documentId: string, content: string, version: number) {
    const updated = await this.contentModel.findOneAndUpdate(
      { documentId, deleted: false, version },
      { $set: { content }, $inc: { version: 1 } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) {
      throw new ConflictException('文档已被其他成员修改，请刷新后重试');
    }
    return updated;
  }

  async compensate(documentId: string, content: string, version: number) {
    await this.contentModel.updateOne(
      { documentId, version },
      { $set: { content }, $inc: { version: 1 } },
    );
  }

  async discard(documentId: string) {
    await this.contentModel.deleteOne({ documentId });
  }

  async softDelete(documentId: string) {
    await this.contentModel.updateOne(
      { documentId },
      { $set: { deleted: true }, $inc: { version: 1 } },
    );
  }
}
