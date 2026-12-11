# Vantrelle Key Management Procedure

Document VP-SEC-07 | Owner: Security Engineering | Status: Approved
Effective: 2026-08-01 | Review by: 2027-08-01

## Key hierarchy

- Data encryption keys are 256-bit AES keys generated inside the key management service.
- Key encryption keys never leave the hardware security modules in their hosting region.
- Data encryption keys are rotated every 6 months.

## Customer-managed keys

- Customer-managed keys are available to Enterprise merchants in the EU region only.
- Customer-managed keys are not available in the UK or US regions.
- Customer-managed keys are a paid add-on and are not included in the Enterprise plan fee.

## Signing

- Webhook payloads are signed with HMAC-SHA256 using a per-endpoint secret.
- Enterprise mutual TLS client certificates use RSA 3072-bit keys.

## Secret keys

- Live secret API keys are shown once at creation and cannot be retrieved later.
- Vantrelle staff will never ask a merchant to disclose a live secret API key.
