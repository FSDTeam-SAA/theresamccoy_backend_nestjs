import { BadRequestException } from '@nestjs/common';
import {
  parseResourceLinks,
  resolveLessonContent,
  toVideoEmbed,
} from './lesson-content';

describe('toVideoEmbed', () => {
  it.each([
    [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    [
      'https://youtu.be/dQw4w9WgXcQ?t=10',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    [
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=x',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    [
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    [
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    ],
    ['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'],
    [
      'https://player.vimeo.com/video/76979871?h=abc',
      'https://player.vimeo.com/video/76979871',
    ],
  ])('embeds %s', (input, expected) => {
    expect(toVideoEmbed(input)).toBe(expected);
  });

  it.each([
    'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://evil.example/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'https://evil.example/https://youtube.com/watch?v=dQw4w9WgXcQ',
    'https://user:pw@www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v="><script>',
    'https://www.youtube.com/watch',
    'https://vimeo.com/not-a-number',
    'javascript:alert(1)',
    'not a url',
    '',
  ])('rejects %s', (input) => {
    expect(toVideoEmbed(input)).toBeNull();
  });
});

describe('parseResourceLinks', () => {
  it('accepts https links and trims names', () => {
    expect(
      parseResourceLinks(
        '[{"name":" Template ","url":"https://example.com/a.xlsx"}]',
      ),
    ).toEqual([{ name: 'Template', url: 'https://example.com/a.xlsx' }]);
  });

  it.each([
    'not json',
    '{"name":"x"}',
    '[{"name":"","url":"https://example.com"}]',
    '[{"name":"x","url":"http://example.com"}]',
    '[{"name":"x","url":"javascript:alert(1)"}]',
    '[{"name":"x","url":"https://u:p@example.com"}]',
    '[{"name":"x"}]',
    `[${Array.from({ length: 21 }, () => '{"name":"x","url":"https://example.com"}').join(',')}]`,
  ])('rejects %s', (input) => {
    expect(() => parseResourceLinks(input)).toThrow(BadRequestException);
  });
});

describe('resolveLessonContent', () => {
  it('stores the link and its embed URL together', () => {
    expect(
      resolveLessonContent({ videoUrl: ' https://youtu.be/dQw4w9WgXcQ ' }),
    ).toEqual({
      videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
      videoEmbedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    });
  });

  it('clears both on an empty link and leaves untouched fields out', () => {
    expect(resolveLessonContent({ videoUrl: '  ' })).toEqual({
      videoUrl: '',
      videoEmbedUrl: '',
    });
    expect(resolveLessonContent({})).toEqual({});
  });

  it('rejects an unsupported video host', () => {
    expect(() =>
      resolveLessonContent({ videoUrl: 'https://evil.example/v' }),
    ).toThrow('YouTube or Vimeo');
  });
});
