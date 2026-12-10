import { AxiosError, AxiosHeaders } from 'axios';
import { handleAxiosError } from './axiosError';

const upstream = (status: number, data: unknown = {}) => {
  const config = { url: '/api/v1/cv/generate', headers: new AxiosHeaders() };
  return new AxiosError('Request failed', 'ERR_BAD_RESPONSE', config, null, {
    status,
    statusText: '',
    data,
    headers: {},
    config,
  });
};

describe('handleAxiosError', () => {
  it.each([400, 401, 403, 404, 500, 502])(
    'maps upstream %i to 502 so callers never see a dependency failure as their own',
    (status) => {
      expect(handleAxiosError(upstream(status)).statusCode).toBe(502);
    },
  );

  it.each([429, 503])('maps upstream %i to retryable 503', (status) => {
    expect(handleAxiosError(upstream(status)).statusCode).toBe(503);
  });

  it('keeps the upstream message for diagnostics', () => {
    const result = handleAxiosError(upstream(401, { message: 'bad api key' }));
    expect(result.errorSources[0]).toEqual({
      path: '/api/v1/cv/generate',
      message: 'bad api key',
    });
  });

  it('maps timeouts to 503', () => {
    const err = new AxiosError('timeout', 'ECONNABORTED', {
      headers: new AxiosHeaders(),
    });
    expect(handleAxiosError(err).statusCode).toBe(503);
  });
});
