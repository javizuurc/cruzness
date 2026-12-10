# Paquete deploy

Implementa el [contrato de paquetes de extensión](../../ARCHITECTURE.md#04-extension-packages);
este documento solo cubre lo específico de despliegue.

Dos agentes (`ci` y `release`), tres skills externas fijadas en `skills-lock.json`, el MCP de GitHub del core
restringido a lectura de Actions, y Dokploy integrado para consultar despliegues.
El paquete diagnostica y prepara; los pipelines publican y despliegan.

## Principios

1. Un fallo se explica con evidencia: el check que falló, el primer error
   accionable y el fichero que lo causa. No se adivina desde la última línea del log.
2. El agente propone el cambio; ejecutar, publicar y promover sigue en el
   pipeline o en el operador.
3. Lectura por defecto. Cada agente recibe herramientas MCP nombradas, no un
   servidor entero: la API key de Dokploy hereda los permisos de su usuario.
4. Credenciales, URLs y destinos viven en el entorno del usuario y no se commitean.

## Activación

```yaml
extensions:
  deploy:
    enabled: true
```

- Con `extensions.deploy.enabled: true` se registran los dos agentes, sus skills
  y el MCP de Dokploy. `extensions.deploy.tools` solo añade extras por rol
  (`ci` o `release`); no hay rol de cardinalidad única.
- Dokploy se registra siempre que el paquete está activo, como SonarQube en
  [security](../security/README.md). Necesita `DOKPLOY_URL` y
  `DOKPLOY_API_KEY` en el entorno del proceso de OpenCode, documentadas en
  `.env.example`. Si faltan, el MCP falla al conectar y los agentes siguen
  funcionando con logs aportados por el usuario.
- El MCP de GitHub es del core: este paquete no lo declara, solo lo usa cuando
  `GITHUB_PERSONAL_ACCESS_TOKEN` está disponible (o `.env.local` en el proyecto).
- CruzNess no carga `.env.local` automáticamente: proporciona las variables al
  proceso de OpenCode o autentica cada servidor según sus instrucciones.

## Agentes

Dos especialistas con MCPs disjuntos; cada uno solo ve los suyos.

| Agente  | Fichero                               | MCPs                                                                                                                                                | Skills                                                  | Cobertura                                                            |
| ------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------- |
| CI      | `extensions/deploy/agents/ci.md`      | GitHub (core): `actions_list`, `actions_get`, `get_job_logs`; más `extensions.deploy.tools.ci`                                                      | `authoring-github-workflows`, `docker-build-strategies` | Diagnóstico de checks fallidos, workflows, builds e imágenes         |
| Release | `extensions/deploy/agents/release.md` | `dokploy`: `project-all`, `application-one`, `application-readLogs`, `deployment-all`, `deployment-readLogs`; más `extensions.deploy.tools.release` | `authoring-release-runbook`                             | Estado desplegado, investigación de fallos y preparación de rollback |

`deploy/ci` puede leer, buscar, editar y cargar skills: solo toca el proyecto,
nunca relanza ni cancela un pipeline. `deploy/release` puede leer, buscar y
cargar skills, pero no editar: no despliega, cancela ni borra. Ninguno tiene
shell, delegación ni Code Mode, y ninguno accede al MCP del otro.

## MCPs

### GitHub (core)

Se reutiliza el servidor que el core ya registra; no se declara en
`extensions.deploy.tools` (su nombre está reservado). `deploy/ci` recibe solo
tres acciones de lectura del toolset de Actions. Si el token no está
configurado, el servidor queda desactivado y el agente trabaja con logs
pegados por el usuario.

`actions_run_trigger` queda denegado a propósito: relanzar o cancelar un run
modifica el repositorio y no es trabajo de un agente de diagnóstico.

### Dokploy (integrado)

Servidor MCP oficial [`@dokploy/mcp`](https://github.com/Dokploy/mcp) por stdio
con `npx -y @dokploy/mcp@0.30.7`. Se cargan solo las categorías `project`,
`application` y `deployment`; la redacción de campos sensibles de las respuestas
(`DOKPLOY_REDACT_ENV`) queda activada.

La API key actúa con los permisos de su usuario. Crea una key dedicada y de
mínimo privilegio, y no uses la de un owner. En Dokploy, además, combina esa key
con un rol que pueda leer historial y logs sin poder desplegar; los roles
personalizados granulares son de Enterprise. El agente solo puede llamar a las
cinco herramientas de lectura listadas arriba: los filtros por tags reducen lo
que se carga, no lo que se permite.

Para habilitar más herramientas hay que editar `agentMcpTools` en
[`extension.mjs`](extension.mjs); no es una opción del yml. Los extras que declares bajo
`extensions.deploy.tools.<rol>` sí reciben su namespace completo, como en los
demás paquetes.

## Skills

- `authoring-release-runbook` (`bm629/agent-skills`, MIT) cubre los pasos de
  release, criterios de verificación y rollback.
- `authoring-github-workflows` (`dotnet/skills`, MIT) cubre sintaxis y revisión
  de workflows de GitHub Actions. El agente usa la guía; CI valida el workflow.
- `docker-build-strategies` se fija desde `docker/skills` en `skills-lock.json`
  (Apache-2.0). Cubre multi-stage, caché, `.dockerignore`, usuario no root y
  tamaño de imagen; la validación del build sigue en CI.
- Las externas se descargan a `.cruzness/cache/extensions/deploy/` solo cuando el
  flag está activo y se desregistran al desactivarlo. La primera activación
  necesita conexión a GitHub y Git instalado.
- [`REGISTRY.md`](REGISTRY.md) se genera desde el lock: no lo edites a mano.
  Regenera con `npm run skills:registry`.

## Fuera de alcance

- No ejecuta despliegues, rollbacks ni relanzamientos, ni siquiera con Dokploy
  configurado: eso queda en el pipeline o en el operador.
- No hay un agente `containers` separado: revisar un Dockerfile y diagnosticar
  su build pertenecen a la misma tarea de CI.
- IaC y cloud quedan para cuando haya un flujo real; hoy pertenecen al roadmap
  de Deploy, no a Security.
- `dokploy-ghcr-deploy` se deja fuera: es una receta concreta de otro proyecto
  para GHCR, no un flujo general.

## Estado y límites

- El paquete está implementado: registra agentes, skills y Dokploy solo cuando
  el flag está activo. Los tests cubren configuración, registro, permisos y el
  contenido de agentes y skills.
- Dokploy y GitHub no se prueban contra servicios reales en CI. Las credenciales
  y la versión de Dokploy son del usuario.
- Los permisos son reglas del agente, no un sandbox para los procesos de los
  conectores ni un sustituto de las políticas del runtime.
