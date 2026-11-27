import { ConfigService } from '@nestjs/config';
import { AiProviderService } from './ai-provider.service';

describe('AI structured response parser', () => {
  const service = new AiProviderService(new ConfigService());
  const output = (content: string) => ({ content, truncated: false });
  afterEach(() => jest.restoreAllMocks());

  it('extracts JSON from surrounding text and preserves brackets in strings', async () => {
    jest.spyOn(service, 'complete').mockResolvedValueOnce(output('{"answerable":true}'))
      .mockResolvedValueOnce(output('\uFEFF```json\n{"score":0.75,"note":"]"}\n```\n说明 [参考]'));
    expect(await service.completeJson([])).toEqual({ answerable: true });
    expect(await service.completeJson([])).toEqual({ score: 0.75, note: ']' });
  });

  it('retries schema failures once and validates the repaired output', async () => {
    const complete = jest.spyOn(service, 'complete').mockResolvedValueOnce(output('{"score":"bad"}'))
      .mockResolvedValueOnce(output('{"score":1}'));
    const validate = (value: unknown) => {
      const score = (value as { score?: unknown })?.score;
      if (typeof score !== 'number') throw new Error('Invalid score');
      return score;
    };
    expect(await service.completeJson([], { validate })).toBe(1);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed JSON after one repair attempt', async () => {
    const complete = jest.spyOn(service, 'complete').mockResolvedValue(output('invalid JSON'));
    await expect(service.completeJson([])).rejects.toThrow('有效结构化数据');
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('recognizes truncated completions before attempting repair', async () => {
    const provider = new AiProviderService(new ConfigService({ OPENAI_API_KEY: 'test' }));
    const request = jest.spyOn(provider, 'request').mockResolvedValue({ choices: [{ message: { content: '{"score":1}' }, finish_reason: 'length' }] });
    await expect(provider.completeJson([], { maxTokens: 50 })).rejects.toThrow('模型输出被截断');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
