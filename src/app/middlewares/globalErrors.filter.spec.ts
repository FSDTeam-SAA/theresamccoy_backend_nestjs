import { ArgumentsHost, HttpException, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { MongoServerError } from 'mongodb';
import { GlobalExceptionFilter } from './globalErrors.filter';

function setup() {
  const reply = jest.fn();
  const filter = new GlobalExceptionFilter({
    httpAdapter: { reply },
  } as unknown as HttpAdapterHost);
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', url: '/api/v1/blog?q=x' }),
      getResponse: () => ({}),
    }),
  } as unknown as ArgumentsHost;
  const error = jest
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);
  const warn = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);
  return { filter, host, reply, error, warn };
}

describe('GlobalExceptionFilter', () => {
  afterEach(() => jest.restoreAllMocks());

  /** What Mongoose's own nested copy of the driver throws: same name, but not our MongoError class. */
  function foreignDriverError(message: string, code: number) {
    return Object.assign(new Error(message), {
      name: 'MongoServerError',
      code,
    });
  }

  it('answers 400, not 500, when a search value contains a NUL byte', () => {
    const { filter, host, reply } = setup();
    filter.catch(
      foreignDriverError(
        'Regular expression cannot contain an embedded null byte',
        51091,
      ),
      host,
    );
    const [, body, status] = reply.mock.calls[0];
    expect(status).toBe(400);
    expect(body.message).toBe('Search text contains an invalid character');
  });

  it('maps a duplicate key from any driver copy to 409', () => {
    const { filter, host, reply } = setup();
    const dup = Object.assign(
      foreignDriverError('E11000 duplicate key', 11000),
      {
        keyValue: { email: 'a@b.test' },
      },
    );
    filter.catch(dup, host);
    expect(reply.mock.calls[0][2]).toBe(409);
  });

  it('still recognises the top-level driver class', () => {
    const { filter, host, reply } = setup();
    filter.catch(
      new MongoServerError({ message: 'E11000 duplicate key', code: 11000 }),
      host,
    );
    expect(reply.mock.calls[0][2]).toBe(409);
  });

  it('logs a client error as one warning line without a stack', () => {
    const { filter, host, error, warn } = setup();
    filter.catch(new HttpException('Unauthorized', 401), host);
    expect(error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(
      '[GET] /api/v1/blog?q=x 401 Unauthorized',
    );
  });

  it('logs a server error with its stack', () => {
    const { filter, host, error, warn, reply } = setup();
    filter.catch(new Error('boom'), host);
    expect(warn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      '[GET] /api/v1/blog?q=x',
      expect.stringContaining('Error: boom'),
    );
    expect(reply.mock.calls[0][2]).toBe(500);
  });
});
