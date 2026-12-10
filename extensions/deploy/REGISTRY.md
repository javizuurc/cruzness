# Deploy skills registry

El lock fija los commits y las rutas de las skills externas que el plugin descarga a la
caché del proyecto y registra solo con `extensions.deploy.enabled: true`.
Al desactivar el paquete elimina esa caché.

La tabla se genera desde el lock: no la edites a mano. Regenera con
`npm run skills:registry`.

<!-- generated:skills start -->

| Skill                        | Origen                                                      | Commit     | Hash |
| ---------------------------- | ----------------------------------------------------------- | ---------- | ---- |
| `authoring-github-workflows` | [dotnet/skills](https://github.com/dotnet/skills)           | `486119e6` | —    |
| `authoring-release-runbook`  | [bm629/agent-skills](https://github.com/bm629/agent-skills) | `7f3a7ecc` | —    |
| `docker-build-strategies`    | [docker/skills](https://github.com/docker/skills)           | `26e3d50a` | —    |

<!-- generated:skills end -->
