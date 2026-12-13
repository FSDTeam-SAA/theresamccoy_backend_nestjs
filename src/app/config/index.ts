import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.join(process.cwd(), '.env') });

const toNumber = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export default {
  appName: process.env.APP_NAME || 'NestJS Boilerplate MongoDB',
  port: toNumber(process.env.PORT, 3000),
  env: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  /** Public website, used in links inside emails (newsletter confirmation). */
  websiteUrl: (
    process.env.WEBSITE_URL ||
    (process.env.CORS_ORIGIN || 'http://localhost:3000').split(',')[0]
  )
    .trim()
    .replace(/\/$/, ''),
  mongoUri:
    process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/nestjs_boilerplate',
  isMongoEnabled: true,
  bcryptSaltRounds: toNumber(process.env.BCRYPT_SALT_ROUNDS, 10),
  jwt: {
    refreshCookieSameSite: (['lax', 'strict', 'none'].includes(
      process.env.REFRESH_COOKIE_SAME_SITE ?? '',
    )
      ? process.env.REFRESH_COOKIE_SAME_SITE
      : 'lax') as 'lax' | 'strict' | 'none',
    jwtSecret: process.env.JWT_SECRET || 'change-me-jwt-secret',
    jwtExpire: process.env.JWT_EXPIRE,
    accessTokenSecret:
      process.env.ACCESS_TOKEN_SECRET || 'change-me-access-token-secret',
    accessTokenExpires: process.env.ACCESS_TOKEN_EXPIRES || '7d',
    refreshTokenSecret:
      process.env.REFRESH_TOKEN_SECRET || 'change-me-refresh-token-secret',
    refreshTokenExpires: process.env.REFRESH_TOKEN_EXPIRES || '90d',
  },
  cloudinary: {
    name: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
    folder: process.env.CLOUDINARY_FOLDER || 'nestjs-boilerplate',
  },
  aws: {
    region: process.env.AWS_REGION,
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    bucket: process.env.AWS_BUCKET_NAME || process.env.AWS_BUCKET,
    folder: (process.env.AWS_UPLOAD_FOLDER || 'uploads').replace(
      /^\/+|\/+$/g,
      '',
    ),
    publicBaseUrl: process.env.AWS_PUBLIC_BASE_URL,
    maxFileSizeMb: toNumber(process.env.AWS_MAX_FILE_SIZE_MB, 50),
    maxFiles: toNumber(process.env.AWS_MAX_FILES, 3),
  },
  email: {
    expires: process.env.EMAIL_EXPIRES,
    host: process.env.EMAIL_HOST,
    port: toNumber(process.env.EMAIL_PORT, 587),
    address: process.env.EMAIL_ADDRESS,
    pass: process.env.EMAIL_PASS,
    from: process.env.EMAIL_FROM,
    to: process.env.EMAIL_TO,
    admin: process.env.ADMIN_EMAIL,
    senderName: process.env.EMAIL_SENDER_NAME || 'NestJS Boilerplate',
  },
  stripe: {
    publicKey: process.env.STRIPE_PUBLISHABLE_KEY,
    secretKey: process.env.STRIPE_SECRET_KEY,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  },
  // ADR-0004: DocuSign embedded signing. Off unless DOCUSIGN_ENABLED=true AND
  // every credential below is set; otherwise contracts use the typed signature.
  docusign: {
    enabled: process.env.DOCUSIGN_ENABLED === 'true',
    integrationKey: process.env.DOCUSIGN_INTEGRATION_KEY || '',
    userId: process.env.DOCUSIGN_USER_ID || '',
    accountId: process.env.DOCUSIGN_ACCOUNT_ID || '',
    // RSA private key (PEM). Newlines may be written as \n in the env file.
    privateKey: (process.env.DOCUSIGN_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
    // account-d.docusign.com = developer sandbox, account.docusign.com = production.
    authServer: process.env.DOCUSIGN_AUTH_SERVER || 'account-d.docusign.com',
    // https://demo.docusign.net/restapi (sandbox) or the account's production base URI.
    basePath: (
      process.env.DOCUSIGN_BASE_PATH || 'https://demo.docusign.net/restapi'
    ).replace(/\/+$/, ''),
    // Connect HMAC key and the public URL DocuSign calls (…/api/v1/docusign/connect).
    connectHmacKey: process.env.DOCUSIGN_CONNECT_HMAC_KEY || '',
    connectUrl: process.env.DOCUSIGN_CONNECT_URL || '',
    // Frontend origins DocuSign returns each signer to after signing.
    returnBookkeeperUrl: (
      process.env.DOCUSIGN_RETURN_BOOKKEEPER_URL || 'http://localhost:3002'
    ).replace(/\/+$/, ''),
    returnBusinessUrl: (
      process.env.DOCUSIGN_RETURN_BUSINESS_URL || 'http://localhost:3001'
    ).replace(/\/+$/, ''),
  },
  auth: {
    // Proposal addendum 03: email verification is part of the auth lifecycle.
    requireEmailVerification:
      process.env.REQUIRE_EMAIL_VERIFICATION !== 'false',
  },
  recaptcha: {
    // Unset secret disables the check (local dev / tests). Required in production.
    secret: process.env.RECAPTCHA_SECRET,
    minScore: toNumber(process.env.RECAPTCHA_MIN_SCORE, 0.5),
  },
  // Shared secret letting trusted frontend servers (SSR, NextAuth) bypass the
  // per-client rate limit. Leave unset to disable the bypass.
  internalApiKey: process.env.INTERNAL_API_KEY,
  // Express `trust proxy` (e.g. `1` or `loopback`) so req.ip is the real client
  // behind Nginx/Docker. Unset = do not trust X-Forwarded-For.
  trustProxy: process.env.TRUST_PROXY,
  throttle: {
    // Requests per minute per client IP.
    globalPerMinute: toNumber(process.env.THROTTLE_GLOBAL_PER_MINUTE, 120),
    authPerMinute: toNumber(process.env.THROTTLE_AUTH_PER_MINUTE, 10),
  },
  ai: {
    baseUrl: (
      process.env.AI_SERVICE_URL || 'https://ai.bookkeepersmarketplace.store'
    ).replace(/\/+$/, ''),
    timeoutMs: toNumber(process.env.AI_SERVICE_TIMEOUT_MS, 45000),
    // Shared secret sent as X-Internal-Key; must equal the AI service's INTERNAL_API_KEY.
    apiKey: process.env.AI_SERVICE_API_KEY || '',
    // ADR-0003: Claude reranks the rule-based matches. Set to "false" to use rules only.
    matchingEnabled: process.env.AI_MATCHING_ENABLED !== 'false',
  },
};
