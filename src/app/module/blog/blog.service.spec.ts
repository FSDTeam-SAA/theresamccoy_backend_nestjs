import { BadRequestException, ConflictException } from '@nestjs/common';
import { BlogService, slugify } from './blog.service';

describe('slugify', () => {
  it('builds clean URLs', () => {
    expect(slugify('  5 Tips: Month-End Close!  ')).toBe(
      '5-tips-month-end-close',
    );
    expect(slugify('Café & Crème')).toBe('cafe-creme');
  });
});

const build = (createImpl?: () => Promise<unknown>) => {
  const created: Record<string, unknown>[] = [];
  const posts = {
    create: jest.fn((doc: Record<string, unknown>) => {
      if (createImpl) return createImpl();
      created.push(doc);
      return Promise.resolve(doc);
    }),
  };
  return { svc: new BlogService(posts as never), created };
};

describe('BlogService', () => {
  it('derives the slug from the title and stamps the publish date', async () => {
    const { svc, created } = build();
    await svc.create('admin1', { title: 'Hello World', published: true });
    expect(created[0]).toMatchObject({
      slug: 'hello-world',
      authorId: 'admin1',
    });
    expect(created[0].publishedAt).toBeInstanceOf(Date);
  });

  it('leaves drafts without a publish date', async () => {
    const { svc, created } = build();
    await svc.create('a', { title: 'Draft' });
    expect(created[0].publishedAt).toBeUndefined();
  });

  it('rejects non-https media, bad types and missing titles', async () => {
    const { svc } = build();
    await expect(
      svc.create('a', { title: 'x', coverUrl: 'http://x.io/a.png' }),
    ).rejects.toThrow(/https/);
    await expect(
      svc.create('a', { title: 'x', resourceUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow(/https/);
    await expect(
      svc.create('a', { title: 'x', type: 'video' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create('a', { title: '  ' })).rejects.toThrow(
      /title is required/,
    );
  });

  it('reports a duplicate slug clearly', async () => {
    const { svc } = build(() =>
      Promise.reject(Object.assign(new Error('dup'), { code: 11000 })),
    );
    await expect(svc.create('a', { title: 'Same' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
