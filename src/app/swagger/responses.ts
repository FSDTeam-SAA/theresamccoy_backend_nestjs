import type { OpenAPIObject } from '@nestjs/swagger';

/**
 * Documents what every operation returns, so the API reference and the
 * generated clients show real responses instead of empty ones. Hand-writing
 * @ApiResponse on ~200 routes drifts; this is derived from each operation's
 * own shape (does it need auth? take a body? path ids?) and from the two
 * envelopes the API actually uses.
 */
type Operation = NonNullable<OpenAPIObject['paths'][string]['get']>;
type ResponseObject = NonNullable<Operation['responses']>[string];

const ENVELOPE_SCHEMA = 'ApiEnvelope';
const ERROR_SCHEMA = 'ApiError';

export const SHARED_SCHEMAS = {
  [ENVELOPE_SCHEMA]: {
    type: 'object',
    description:
      'Success envelope. `data` is the result; lists add `meta` (pagination) or return the array directly.',
    properties: {
      success: { type: 'boolean', example: true },
      message: { type: 'string', example: 'Retrieved successfully' },
      data: {
        description: 'The result; shape depends on the route',
        nullable: true,
      },
      meta: {
        type: 'object',
        nullable: true,
        description: 'Pagination for list routes',
        properties: {
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 10 },
          total: { type: 'integer', example: 42 },
        },
      },
    },
  },
  [ERROR_SCHEMA]: {
    type: 'object',
    description: 'Error envelope returned for every failure.',
    required: ['success', 'statusCode', 'message'],
    properties: {
      success: { type: 'boolean', example: false },
      statusCode: { type: 'integer', example: 400 },
      message: { type: 'string', example: 'Validation failed' },
      errorSources: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string', example: 'email' },
            message: { type: 'string', example: 'Valid email is required' },
          },
        },
      },
      code: {
        type: 'string',
        description:
          'Stable machine-readable code when one applies, e.g. EMAIL_NOT_VERIFIED',
        example: 'EMAIL_NOT_VERIFIED',
      },
    },
  },
} as const;

const errorResponse = (description: string): ResponseObject => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: `#/components/schemas/${ERROR_SCHEMA}` },
    },
  },
});

const hasParam = (operation: Operation, where: 'path' | 'query') =>
  (operation.parameters ?? []).some((p) => !('$ref' in p) && p.in === where);

/** Adds success-envelope and error responses to one operation (never overwrites ones set by hand). */
export function documentResponses(
  method: string,
  path: string,
  operation: Operation,
) {
  const responses = (operation.responses ??= {});
  const secured = (operation.security ?? []).length > 0;

  // Success: keep Nest's status code, add the envelope when no schema was declared.
  for (const [code, response] of Object.entries(responses)) {
    if (!code.startsWith('2') || !response || '$ref' in response) continue;
    response.content ??= {
      'application/json': {
        schema: { $ref: `#/components/schemas/${ENVELOPE_SCHEMA}` },
      },
    };
  }

  const add = (code: string, description: string) => {
    responses[code] ??= errorResponse(description);
  };
  const takesInput =
    !!operation.requestBody ||
    hasParam(operation, 'path') ||
    hasParam(operation, 'query');
  if (takesInput) add('400', 'Validation failed or malformed request');
  if (secured) {
    add('401', 'Missing, expired or invalid access token');
    add('403', 'Your role may not use this endpoint');
  }
  if (hasParam(operation, 'path'))
    add('404', 'The requested record does not exist');
  if (
    ['post', 'put', 'patch', 'delete'].includes(method) &&
    path !== '/api/v1/auth/login'
  )
    add('409', 'The record is in a state that does not allow this action');
  add('429', 'Too many requests: slow down and retry');
  add('500', 'Unexpected server error');
}

/** Registers the shared schemas and documents every operation. */
export function documentAllResponses(document: OpenAPIObject) {
  document.components ??= {};
  document.components.schemas = {
    ...(document.components.schemas ?? {}),
    ...SHARED_SCHEMAS,
  } as unknown as NonNullable<OpenAPIObject['components']>['schemas'];
  for (const [path, item] of Object.entries(document.paths))
    for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
      const operation = item[method];
      if (operation) documentResponses(method, path, operation);
    }
}
