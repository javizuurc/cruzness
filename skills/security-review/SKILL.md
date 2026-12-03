---
name: Security Review
description: Run the available security scanners, deduplicate, and verify each finding against the source before reporting it.
---

# Security Review

Review a change or a repository without inventing findings. The scanner proposes
candidates; the source decides.

## When to use it

- Before reporting a security change as complete.
- When the user asks for a security review, an audit, or a check of a diff.
- When a scanner already produced output and it needs triage.

## Steps

1. Fix the scope: `git diff` against the agreed base, or the paths the user
   named. Do not widen it silently.
2. Run only the scanners that are installed and configured. Typical commands:

   ```sh
   semgrep scan --config auto --json
   trivy fs --format json --output trivy.json .
   gitleaks detect --report-format json --report-path gitleaks.json
   osv-scanner --format json -r .
   sonar-scanner
   ```

   Use JSON or SARIF. If a scanner is missing, record the gap; do not replace it
   with a guess.

3. Deduplicate by file, line range, and weakness class. Keep the highest-quality
   description and every scanner that corroborates it.
4. Verify each candidate in the source:
   - Is the input reachable from an untrusted boundary?
   - Is there a guard, validation, or framework default that already blocks it?
   - Does the finding survive the real configuration, not only the scanner's
     model?
5. Classify: `confirmed`, `needs manual review`, or `false positive`, with a
   one-line reason.
6. Report only confirmed and needs-review items; keep false positives in an
   appendix when they explain a suppressed rule.

## Reporting

For each item: file:line, severity (`critical`/`high`/`medium`/`low`), weakness
(OWASP/CWE when it fits), confidence, evidence path, and the smallest fix.
Never paste a real secret: redact it and name the location.

## Limits

- A clean scan is not proof of security; say what was not covered.
- Do not edit tests or suppress rules to make a scan pass.
- Do not run active scans against a live service from this skill.
