import config from '../../config';

/** True only when DocuSign is switched on AND every credential is present. */
export function isDocusignEnabled(): boolean {
  const d = config.docusign;
  return (
    d.enabled &&
    !!d.integrationKey &&
    !!d.userId &&
    !!d.accountId &&
    !!d.privateKey &&
    !!d.connectHmacKey
  );
}

/** Names of missing settings, for a clear log line at startup. */
export function missingDocusignSettings(): string[] {
  const d = config.docusign;
  const required: [string, string][] = [
    ['DOCUSIGN_INTEGRATION_KEY', d.integrationKey],
    ['DOCUSIGN_USER_ID', d.userId],
    ['DOCUSIGN_ACCOUNT_ID', d.accountId],
    ['DOCUSIGN_PRIVATE_KEY', d.privateKey],
    ['DOCUSIGN_CONNECT_HMAC_KEY', d.connectHmacKey],
  ];
  return required.filter(([, value]) => !value).map(([name]) => name);
}
