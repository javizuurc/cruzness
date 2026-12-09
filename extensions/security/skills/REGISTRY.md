# Security skills registry

El lock fija los commits y las rutas de las skills externas que el plugin descarga a la
caché del proyecto y registra solo con `extensions.security.enabled: true`.
Al desactivar el paquete elimina esa caché.

La tabla se genera desde el lock: no la edites a mano. Regenera con
`npm run skills:registry`.

<!-- generated:skills start -->

| Skill                       | Origen                                                                | Commit     | Hash |
| --------------------------- | --------------------------------------------------------------------- | ---------- | ---- |
| `codeql`                    | [trailofbits/skills](https://github.com/trailofbits/skills)           | `149d7b21` | —    |
| `cvss-scoring`              | [trailofbits/skills](https://github.com/trailofbits/skills)           | `149d7b21` | —    |
| `differential-review`       | [trailofbits/skills](https://github.com/trailofbits/skills)           | `149d7b21` | —    |
| `fp-check`                  | [trailofbits/skills](https://github.com/trailofbits/skills)           | `149d7b21` | —    |
| `owasp-security`            | [agamm/claude-code-owasp](https://github.com/agamm/claude-code-owasp) | `1ae29cb2` | —    |
| `sarif-parsing`             | [trailofbits/skills](https://github.com/trailofbits/skills)           | `149d7b21` | —    |
| `semgrep`                   | [trailofbits/skills](https://github.com/trailofbits/skills)           | `149d7b21` | —    |
| `supply-chain-risk-auditor` | [trailofbits/skills](https://github.com/trailofbits/skills)           | `149d7b21` | —    |

<!-- generated:skills end -->

## Notas

- `threat-model` sigue vendored en `extensions/security/skills/` porque es
  contenido propio; el lock solo cubre las externas.
- `insecure-defaults` queda fuera: upstream no publica `SKILL.md`
  (solo commands y references).
- CC-BY-SA-4.0 (Trail of Bits) obliga a atribución y a compartir igual; las
  skills se ejecutan con permisos completos: revisión humana antes de fijar
  cada commit.
