import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Request, Response } from 'express';
import { Error as MongooseError } from 'mongoose';
import { MongoError } from 'mongodb';

import { ValidationError } from 'class-validator';
import { handleClassValidatorErrors } from '../errors/classValidatorErrors';
import { handleHttpException } from '../errors/httpException';
import { MulterError } from 'multer';
import { handleMulterError } from '../errors/multerError';
import {
  handleCloudinaryError,
  isCloudinaryError,
} from '../errors/cloudinaryError';
import { ZodError } from 'zod';
import { handleZodError } from '../errors/zodError';
import { handleMongooseValidationError } from '../errors/mongooseValidationError';
import { handleCastError } from '../errors/castError';
import { handleDuplicateKeyError } from '../errors/duplicateKeyError';
import {
  JsonWebTokenError,
  NotBeforeError,
  TokenExpiredError,
} from '@nestjs/jwt';
import { handleJwtError } from '../errors/jwtError';
import { handleSyntaxError } from '../errors/syntaxError';
import { handleProgrammerError } from '../errors/programmerError';
import { AxiosError } from 'axios';
import { handleAxiosError } from '../errors/axiosError';
import config from '../config';

// Types
export interface TErrorSource {
  path: string | number;
  message: string;
}

export interface TErrorResponse {
  success: false;
  statusCode: number;
  message: string;
  errorSources: TErrorSource[];
  /** Stable machine-readable code (e.g. EMAIL_NOT_VERIFIED) when the thrower supplied one. */
  code?: string;
  stack?: string | null;
}

/**
 * Mongoose bundles its own copy of the `mongodb` driver, so `instanceof MongoError` against the top-level
 * package is false for errors thrown by queries. Recognise driver errors by name instead.
 */
function isMongoDriverError(err: unknown): err is MongoError {
  return err instanceof Error && /^Mongo[A-Za-z]*Error$/.test(err.name);
}

@Catch()
export class GlobalExceptionFilter<T> implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(err: T, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const isDev = config.env === 'development';

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Something went wrong!';
    let errorSources: TErrorSource[] = [
      { path: '', message: 'Something went wrong' },
    ];

    // 1️ Raw class-validator ValidationError[]
    if (
      Array.isArray(err) &&
      err.length > 0 &&
      err[0] instanceof ValidationError
    ) {
      statusCode = HttpStatus.BAD_REQUEST;
      ({ message, errorSources } = handleClassValidatorErrors(
        err as ValidationError[],
      ));
    }

    // 2  NestJS HttpException
    else if (err instanceof HttpException) {
      const res = err.getResponse() as any;
      if (
        typeof res === 'object' &&
        Array.isArray(res.message) &&
        res.message[0] instanceof ValidationError
      ) {
        statusCode = err.getStatus();
        ({ message, errorSources } = handleClassValidatorErrors(
          res.message as ValidationError[],
        ));
      } else {
        ({ statusCode, message, errorSources } = handleHttpException(err));
      }
    }

    // 3  Multer Error
    else if (err instanceof MulterError) {
      ({ statusCode, message, errorSources } = handleMulterError(err));
    }

    // 4  Cloudinary Error
    else if (isCloudinaryError(err)) {
      ({ statusCode, message, errorSources } = handleCloudinaryError(err));
    }

    // 5  ZodError
    else if (err instanceof ZodError) {
      ({ statusCode, message, errorSources } = handleZodError(err));
    }

    // 6 Mongoose ValidationError
    else if (
      err instanceof Error &&
      err.name === 'ValidationError' &&
      'errors' in err
    ) {
      ({ statusCode, message, errorSources } = handleMongooseValidationError(
        err as unknown as MongooseError.ValidationError,
      ));
    }

    // 7  Mongoose CastError
    else if (err instanceof MongooseError.CastError) {
      ({ statusCode, message, errorSources } = handleCastError(err));
    }

    // 8  MongoDB Duplicate Key
    else if (isMongoDriverError(err) && err.code === 11000) {
      ({ statusCode, message, errorSources } = handleDuplicateKeyError(err));
    }

    // 8b A search value with a NUL byte: MongoDB refuses to build the regex. Bad input, not a server fault.
    else if (
      isMongoDriverError(err) &&
      /embedded null byte/i.test(err.message)
    ) {
      statusCode = HttpStatus.BAD_REQUEST;
      message = 'Search text contains an invalid character';
      errorSources = [{ path: '', message }];
    }

    // 9 JWT Errors
    else if (
      err instanceof TokenExpiredError ||
      err instanceof NotBeforeError ||
      err instanceof JsonWebTokenError
    ) {
      ({ statusCode, message, errorSources } = handleJwtError(err));
    }

    // 1️0  SyntaxError (bad JSON body)
    else if (err instanceof SyntaxError && 'body' in err) {
      ({ statusCode, message, errorSources } = handleSyntaxError());
    }

    // 11  TypeError / RangeError
    else if (err instanceof TypeError || err instanceof RangeError) {
      ({ statusCode, message, errorSources } = handleProgrammerError(err));
    }

    // 12  Axios Error (external API call)
    else if (err instanceof AxiosError || (err as any)?.isAxiosError === true) {
      ({ statusCode, message, errorSources } = handleAxiosError(
        err as AxiosError,
      ));
    }

    // 13  Generic JS Error
    else if (err instanceof Error && isDev) {
      // Unclassified errors are 500s; only echo internals in development.
      message = err.message;
      errorSources = [{ path: '', message: err.message }];
    }

    // Client errors are routine (expired tokens, bad ids, scanners): one line, no stack, so real
    // failures are not buried. Server errors keep the full stack.
    const where = `[${request.method}] ${request.url}`;
    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(where, err instanceof Error ? err.stack : String(err));
    } else {
      this.logger.warn(`${where} ${statusCode} ${message}`);
    }

    const thrown =
      err instanceof HttpException ? (err.getResponse() as unknown) : null;
    const code =
      thrown &&
      typeof thrown === 'object' &&
      typeof (thrown as { code?: unknown }).code === 'string'
        ? (thrown as { code: string }).code
        : undefined;

    const body: TErrorResponse = {
      success: false,
      statusCode,
      message,
      errorSources,
      ...(code ? { code } : {}),
      stack: isDev && err instanceof Error ? err.stack : null,
    };

    httpAdapter.reply(response, body, statusCode);
  }
}
