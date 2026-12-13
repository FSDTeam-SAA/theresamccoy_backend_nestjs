import type { OpenAPIObject } from '@nestjs/swagger';
import { documentAllResponses, documentResponses } from './responses';

type Op = Parameters<typeof documentResponses>[2];

describe('documentResponses', () => {
  it('adds the success envelope to 2xx responses that declared no schema', () => {
    const op: Op = { responses: { '200': { description: 'OK' } } };
    documentResponses('get', '/api/v1/x', op);
    expect(op.responses['200']).toMatchObject({
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/ApiEnvelope' },
        },
      },
    });
  });

  it('keeps a success schema a developer wrote by hand', () => {
    const custom = {
      'application/json': { schema: { type: 'string' as const } },
    };
    const op: Op = {
      responses: { '201': { description: 'Created', content: custom } },
    };
    documentResponses('post', '/api/v1/x', op);
    expect((op.responses['201'] as { content: unknown }).content).toBe(custom);
  });

  it('documents auth errors only for secured routes', () => {
    const secured: Op = { security: [{ 'access-token': [] }], responses: {} };
    const open: Op = { responses: {} };
    documentResponses('get', '/api/v1/a', secured);
    documentResponses('get', '/api/v1/b', open);
    expect(Object.keys(secured.responses)).toEqual(
      expect.arrayContaining(['401', '403']),
    );
    expect(Object.keys(open.responses)).not.toContain('401');
    expect(Object.keys(open.responses)).not.toContain('403');
  });

  it('documents 400/404 from the inputs, 409 for writes, and 429/500 always', () => {
    const op: Op = {
      requestBody: { content: {} },
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {},
    };
    documentResponses('patch', '/api/v1/x/{id}', op);
    expect(Object.keys(op.responses).sort()).toEqual([
      '400',
      '404',
      '409',
      '429',
      '500',
    ]);

    const read: Op = { responses: {} };
    documentResponses('get', '/api/v1/y', read);
    expect(Object.keys(read.responses).sort()).toEqual(['429', '500']);
  });

  it('never replaces an error response documented by hand', () => {
    const own = { description: 'Custom 404' };
    const op: Op = {
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: { '404': own },
    };
    documentResponses('get', '/api/v1/z/{id}', op);
    expect(op.responses['404']).toBe(own);
  });
});

describe('documentAllResponses', () => {
  it('registers the shared schemas and covers every operation', () => {
    const doc = {
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      paths: {
        '/a': { get: { responses: { '200': { description: 'OK' } } } },
        '/b': {
          post: {
            requestBody: { content: {} },
            responses: { '201': { description: 'Created' } },
          },
        },
      },
      components: { schemas: { Existing: { type: 'object' } } },
    } as unknown as OpenAPIObject;

    documentAllResponses(doc);

    expect(Object.keys(doc.components!.schemas!)).toEqual(
      expect.arrayContaining(['Existing', 'ApiEnvelope', 'ApiError']),
    );
    for (const op of [doc.paths['/a'].get!, doc.paths['/b'].post!])
      expect(Object.keys(op.responses)).toEqual(
        expect.arrayContaining(['429', '500']),
      );
  });
});
