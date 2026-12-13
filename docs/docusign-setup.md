# DocuSign setup

Contracts are signed with DocuSign when `DOCUSIGN_ENABLED=true` and every credential is set.
Otherwise they use the typed signature (which now records the signer's IP, browser and time).
See `docs/adr/0004-docusign-behind-feature-flag.md` for the design.

## 1. Developer sandbox (free)
1. Create a developer account at https://developers.docusign.com.
2. **Apps and Keys → Add App**: copy the **Integration Key** (`DOCUSIGN_INTEGRATION_KEY`) and your
   **User ID** (`DOCUSIGN_USER_ID`) and **API Account ID** (`DOCUSIGN_ACCOUNT_ID`).
3. Under *Authentication* generate an **RSA keypair**; copy the private key into
   `DOCUSIGN_PRIVATE_KEY` (newlines as `\n`).
4. Add a **redirect URI** for the app (any, e.g. `https://localhost`); the JWT grant does not use it.
5. **Grant consent once** as the sending user by opening in a browser:
   `https://account-d.docusign.com/oauth/auth?response_type=code&scope=signature%20impersonation&client_id=<INTEGRATION_KEY>&redirect_uri=<REDIRECT_URI>`
   and clicking *Accept*. Without this, authentication fails with `consent_required`.

## 2. Connect (webhook)
1. **Settings → Connect → Add configuration → Custom**; turn **Include HMAC Signature** on and create a key
   (`DOCUSIGN_CONNECT_HMAC_KEY`).
2. Per-envelope notifications are used, so the API only needs a public HTTPS URL:
   `DOCUSIGN_CONNECT_URL=https://<api-host>/api/v1/docusign/connect`.
3. Without it, signatures are still picked up when a signer returns to the app.

## 3. Environment
See the DocuSign block in `.env.example`. `DOCUSIGN_RETURN_BOOKKEEPER_URL` and
`DOCUSIGN_RETURN_BUSINESS_URL` are the frontend origins signers come back to.

## 4. Check it works
1. Start the API; the log must not say "DOCUSIGN_ENABLED=true but … not set".
2. `GET /api/v1/engagement/signing-mode` → `{"method":"docusign"}`.
3. As the bookkeeper open a contract in `contacted` status and choose *Review and sign with DocuSign*,
   sign, and return; the contract moves to `bookkeeper_signed`. Repeat as the business owner.
4. When both have signed, the **signed contract** and the **certificate of completion** appear in the
   engagement's document vault.

## Going to production
Switch `DOCUSIGN_AUTH_SERVER` to `account.docusign.com`, `DOCUSIGN_BASE_PATH` to the account's production
base URI, create the integration key in production (after DocuSign's *Go-Live* review), and grant consent
again in production.

## Troubleshooting
| Symptom | Cause |
|---|---|
| `consent_required` in the log | Step 1.5 not done for this environment. |
| "Electronic signing is temporarily unavailable" | Authentication or API call failed; the log has the DocuSign error code. |
| Signer returns but contract stays unsigned | Signer cancelled or did not finish; no Connect URL set and they closed the tab before returning. Open the contract page again, which re-checks DocuSign. |
| 401 on `/docusign/connect` | HMAC key mismatch between DocuSign and `DOCUSIGN_CONNECT_HMAC_KEY`. |
