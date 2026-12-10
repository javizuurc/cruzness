# Frontend skills registry

El lock fija los commits y las rutas de las skills que el plugin descarga a la
caché del proyecto y registra solo con `extensions.frontend.enabled: true`.
Al desactivar el paquete elimina esa caché.

La tabla se genera desde el lock: no la edites a mano. Regenera con
`npm run skills:registry`.

<!-- generated:skills start -->

| Skill                         | Origen                                                                                                | Commit     | Hash |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- | ---------- | ---- |
| `design-taste-frontend`       | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill)                                       | `952435f6` | —    |
| `frontend-design`             | [anthropics/skills](https://github.com/anthropics/skills)                                             | `6e83444f` | —    |
| `gsap-core`                   | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | —    |
| `gsap-frameworks`             | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | —    |
| `gsap-performance`            | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | —    |
| `gsap-plugins`                | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | —    |
| `gsap-react`                  | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | —    |
| `gsap-scrolltrigger`          | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | —    |
| `gsap-timeline`               | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | —    |
| `gsap-utils`                  | [greensock/gsap-skills](https://github.com/greensock/gsap-skills)                                     | `aed9cfd3` | —    |
| `impeccable`                  | [pbakaus/impeccable](https://github.com/pbakaus/impeccable)                                           | `b5394650` | —    |
| `make-interfaces-feel-better` | [jakubkrehel/make-interfaces-feel-better](https://github.com/jakubkrehel/make-interfaces-feel-better) | `7e2fab59` | —    |
| `modern-web-guidance`         | [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance)               | `9eb7c288` | —    |
| `transitions-dev`             | [Jakubantalik/transitions.dev](https://github.com/Jakubantalik/transitions.dev)                       | `fd4d62bf` | —    |
| `transitions-polish`          | [Jakubantalik/transitions.dev](https://github.com/Jakubantalik/transitions.dev)                       | `fd4d62bf` | —    |

<!-- generated:skills end -->

## Notas

- SEO y analytics no traen skills propias del proyecto origen: trabajan con
  sus MCPs y las skills frontend incluidas.
- `modern-web-guidance` es obligatoria primero en cualquier tarea HTML/CSS
  o JS de cliente (los pesos del modelo contienen patrones obsoletos).
