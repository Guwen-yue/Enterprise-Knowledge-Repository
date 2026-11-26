import { ConfigService } from '@nestjs/config';
import { AiProviderService } from './ai-provider.service';

describe('AI structured response parser', () => {
  const service = new AiProviderService(new ConfigService());
  it('preserves plain JSON and strips only Markdown fences', async () => {
    jest.spyOn(service, 'complete').mockResolvedValueOnce('{"answerable":true}')
      .mockResolvedValueOnce(String.fromCharCode(96).repeat(3) + 'json\n{"score":0.75}\n' + String.fromCharCode(96).repeat(3));
    expect(await service.completeJson([])).toEqual({ answerable: true });
    expect(await service.completeJson([])).toEqual({ score: 0.75 });
  });
  it('rejects malformed JSON instead of returning an invented answer', async () => {
    jest.spyOn(service, 'complete').mockResolvedValueOnce('invalid JSON');
    await expect(service.completeJson([])).rejects.toThrow('有效结构化数据');
  });
});
