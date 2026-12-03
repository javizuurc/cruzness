---
name: Threat Model
description: STRIDE analysis of a diff or architecture with assets, trust boundaries, abuse cases, and explicit assumptions.
---

# Threat Model

Model the design before reviewing lines. The output is short enough to act on.

## When to use it

- A new endpoint, authentication flow, permission model, file upload, webhook,
  or integration with a third party.
- A change that moves a trust boundary: new service, new queue, new token,
  new tenant.
- The user asks for a threat model, a security design review, or an abuse-case
  analysis.

## Steps

1. List assets: data, credentials, money, availability, and reputation.
2. Draw the boundaries: browser, API, worker, database, third-party service,
   operator. Name what crosses each boundary and who controls it.
3. Apply STRIDE to each boundary and asset:
   - Spoofing, Tampering, Repudiation, Information disclosure, Denial of
     service, Elevation of privilege.
4. For each credible threat, write an abuse case: actor, preconditions, action,
   impact.
5. Check the defaults: fail-open behavior, permissive CORS, missing
   authorization on object access, tokens in logs, unbounded input.
6. Propose the smallest mitigation per threat and name the residual risk.

## Output

| Boundary | Threat | Abuse case | Impact | Mitigation | Residual |
| -------- | ------ | ---------- | ------ | ---------- | -------- |

Close with assumptions and what was out of scope. If the design is unknown,
state the assumption instead of inventing it.

## Limits

- This is a design analysis, not a scanner. Hand code-level verification to
  `security-review`.
- Do not expand into active testing; that is the `security/pentest` agent.
