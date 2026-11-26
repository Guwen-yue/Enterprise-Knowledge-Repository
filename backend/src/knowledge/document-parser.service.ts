import { BadRequestException, Injectable } from '@nestjs/common';
import path from 'node:path';
import mammoth from 'mammoth';

@Injectable()
export class DocumentParserService {
  async parse(file: Express.Multer.File) {
    const extension = path.extname(file.originalname).toLowerCase();
    let content = '';
    if (['.txt', '.md', '.csv'].includes(extension)) {
      try { content = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer); }
      catch { throw new BadRequestException('文本文件请使用 UTF-8 编码保存'); }
    } else if (extension === '.docx') {
      content = (await mammoth.extractRawText({ buffer: file.buffer })).value;
    } else if (extension === '.pdf') {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const document = await pdfjs.getDocument({
        data: new Uint8Array(file.buffer), useSystemFonts: true,
      }).promise;
      try {
        if (document.numPages > 200) throw new BadRequestException('PDF 最多支持 200 页');
        for (let page = 1; page <= document.numPages; page++) {
          const data = await (await document.getPage(page)).getTextContent();
          content += data.items.map((item) => 'str' in item ? item.str : '').join(' ') + '\n';
        }
      } finally { await document.destroy(); }
    } else {
      throw new BadRequestException('支持 TXT、Markdown、CSV、PDF 和 DOCX');
    }
    if (!content.trim()) throw new BadRequestException('未能读取文本，扫描件请先进行 OCR');
    if (content.length > 500000) throw new BadRequestException('文档文本超过 50 万字符，请拆分后上传');
    return { content: content.trim(), fileType: extension.slice(1) };
  }
}
