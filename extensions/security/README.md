# Paquete security

Implementa el [contrato de paquetes de extensión](../../ARCHITECTURE.md#04-extension-packages);
este documento solo recoge lo específico de seguridad. El [paquete frontend](../frontend/README.md)
es la implementación de referencia.

Dos agentes (`appsec` y `pentest`), una skill vendorizada (`threat-model`),
`security-review` en el baseline core, REA integrado, SonarQube opt-in y MCPs
opcionales que declares bajo `extensions.security.tools`. No es un escáner por sí mismo; conecta los que el
usuario tenga y verifica sus hallazgos.

## Principios

1. Verifica los hallazgos con evidencias. Usa escáneres cuando añadan cobertura;
   un LLM solo no es un control de seguridad.
2. MCP solo cuando aporta estado o contexto remoto. Si el scanner ya es un CLI,
   no añadas un MCP: el usuario lo ejecuta y su informe entra como evidencia.
3. Los agentes no lanzan escaneos activos contra servicios.
4. Cuentas, tokens y targets viven en el entorno del usuario y no se commitean.
5. Plugins y skills corren con los permisos del agente: se revisan y se fijan
   versiones antes de instalarlos.

## Activación

```yaml
extensions:
  security:
    enabled: true
    tools:
      appsec:
        - name: semgrep
          type: local
          command: ["semgrep", "mcp"]
        - name: trivy
          type: local
          command: ["trivy", "mcp"]
        - name: socket
          type: remote
          url: https://mcp.socket.dev/
      pentest:
        name: burp
        type: remote
        url: http://127.0.0.1:9876/mcp
```

- Con `extensions.security.enabled: true`, REA se registra siempre. SonarQube es opt-in con `extensions.security.sonarqube.enabled: true`.
  `extensions.security.tools` solo añade extras: Semgrep, Trivy, un SaaS o Burp/ZAP.
  REA se descarga con `npx` al iniciar su servidor; no requiere declararlo en el YAML.
  Los extras que necesitan binario o cuenta los instalas tú.
- `extensions.security.tools.appsec` admite varias definiciones, pero se recomienda **un
  solo proveedor SaaS** para no solapar escáneres ni duplicar credenciales.
- `extensions.security.tools.pentest` admite una sola definición. El agente no requiere un
  proveedor para revisar evidencia existente.

## Agentes

Dos especialistas con MCPs disjuntos, igual que frontend. No hay un tercero de
cloud: IaC, contenedores y cloud pertenecen a Deploy, no a Security.

| Agente  | Fichero                                 | MCPs                                                                                        | Skills                                                                                                                                                                    | Cobertura                                                                                                 |
| ------- | --------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| AppSec  | `extensions/security/agents/appsec.md`  | `rea`, `sonarqube` (opt-in), más `extensions.security.tools.appsec` (Semgrep, Trivy o SaaS) | `security-review`, `threat-model`, `owasp-security`, `differential-review`, `codeql`, `semgrep`, `sarif-parsing`, `supply-chain-risk-auditor`, `fp-check`, `cvss-scoring` | Revisión de código, authn/authz, secretos, dependencias, IaC, threat modeling y reverse engineering local |
| Pentest | `extensions/security/agents/pentest.md` | Ningún MCP requerido                                                                        | Ninguna skill requerida                                                                                                                                                   | Revisión de evidencia dinámica existente de un objetivo autorizado                                        |

`security/appsec` puede leer y buscar en el proyecto, cargar skills y usar sus
MCP asignados. `security/pentest` solo puede leer archivos del proyecto:
no puede usar MCP, aunque `extensions.security.tools.pentest` registre uno. Exige un
`scope.md` con objetivo, ventana, autorización y exclusiones antes de revisar
evidencia. Ninguno tiene edición, shell, delegación ni Code Mode.

## MCPs

### REA (base)

Se registra siempre al activar el paquete; no se declara en `cruzness.yml`.
OpenCode lo inicia con `npx -y rea-agents@6.10.1 mcp`, que descarga esa versión
fijada si no está disponible localmente. Requiere Node.js. Para decompilación
nativa puede necesitar además un proveedor compatible, que se configura aparte.

REA permite investigar artefactos locales sin código fuente. Úsalo solo con
software propio o autorizado; pregunta antes de lanzar el objetivo o realizar
análisis dinámico. No lo uses para escanear servicios remotos ni sustituye la
verificación de hallazgos contra el código fuente.

### Opcionales, sin cuenta

No se registran por defecto. Se declaran bajo `extensions.security.tools.appsec` como
`type: local` cuando el binario esté instalado en la máquina.

| Servidor  | Arranque                                 | Qué aporta                                                                      | Notas                                                                                                                  |
| --------- | ---------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `semgrep` | `semgrep mcp`                            | SAST con más de 10.000 reglas y reglas propias; el agente itera sobre hallazgos | Licencia LGPL-2.1. El repo `semgrep/mcp` está archivado: el servidor vive ahora en el binario oficial (`semgrep mcp`). |
| `trivy`   | `trivy plugin install mcp` + `trivy mcp` | Contenedores, IaC, secretos, SBOM y licencias                                   | Apache-2.0. El plugin MCP se instala aparte; comprobar que la plataforma tenga binario publicado.                      |

`semgrep` cubre SAST; las reglas de secrets y supply chain de Semgrep dependen
del plan contratado. No lo vendas como escáner de secretos si usas el plan OSS.

### SaaS, elegir uno

| Servidor      | Arranque                                                                | Qué aporta                                                        | Cuándo elegirlo                                                          |
| ------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `snyk`        | `snyk mcp` (servidor local; flags en la doc de Snyk) y `snyk auth`      | SCA, SAST, IaC, contenedores, secretos y SBOM en un solo servidor | Ya se paga Snyk; es la opción con más cobertura por una sola integración |
| `socket`      | `https://mcp.socket.dev/` con OAuth                                     | Cadena de suministro: malware, typosquatting y riesgo de paquetes | El foco es supply chain y no se quiere otra cuenta de SAST               |
| `gitguardian` | `uvx --from git+https://github.com/GitGuardian/ggmcp.git gg-mcp-server` | Incidentes de secretos y su remediación                           | La organización ya usa GitGuardian; si no, `gitleaks` por CLI es gratis  |

`github` no aparece aquí a propósito: el core lo registra como servidor propio y
los agentes de este paquete solo reciben los suyos, así que no lo usan, y
declararlo en `extensions.security.tools` falla por nombre reservado.

Recomendación sin coste adicional: REA (base) + `semgrep` + `trivy`. Añadir Snyk solo si ya está
contratado; Socket si el problema es la cadena de suministro; GitGuardian solo si
la organización lo usa.

### SonarQube (opt-in)

Activa `extensions.security.sonarqube.enabled: true` junto con el paquete.
Si omites la opción o la pones a `false`, no se registra el MCP ni se conceden
permisos a AppSec. Requiere Docker y usa `sonarsource/sonarqube-mcp:1.34.0.5518`.

Por defecto, configura las variables en el entorno del proceso de OpenCode (ver [`.env.example`](../../.env.example)):

- `SONARQUBE_TOKEN`: token de usuario del servidor correspondiente o de Cloud.
- `SONARQUBE_URL`: por defecto, `http://host.docker.internal:9000` en Docker Desktop.
  En Linux usa una dirección accesible desde el contenedor. Para Cloud usa
  `https://sonarcloud.io` y para un servidor remoto, su URL.
- `SONARQUBE_ORG`: solo para Cloud si el token no puede listar organizaciones.

Si falta el token o el servidor no está accesible, el MCP falla al conectar y
el resto de agentes sigue funcionando.

El contenedor oficial `sonarsource/sonarqube-mcp` expone issues, quality gates,
security hotspots, dependency risks, cobertura, proyectos, reglas, fuentes y
duplicaciones con su configuración por defecto. Si quieres recortar contexto,
añade `SONARQUBE_TOOLSETS` al `command` del servidor en [`extension.mjs`](extension.mjs);
no es una opción del yml.

### SonarQube local

Para usar el servidor de Compose, activa este modo en `cruzness.yml`. Quita
cualquier registro manual de `sonarqube` en `opencode.jsonc`: la extensión
registra el MCP y monta el proyecto en solo lectura.

```yaml
extensions:
  security:
    enabled: true
    sonarqube:
      enabled: true
      local: true
```

Desde el proyecto, apunta al [Compose del paquete](../../scripts/sonar/compose.sonar.local.yml).
Si ya tienes una instancia, **antes del primer `up`** pon en `.env.local`
su nombre de proyecto Compose (`SONAR_COMPOSE_PROJECT`), su red (`SONAR_NETWORK`)
y la contraseña original de PostgreSQL (`SONAR_DB_PASSWORD`). Cambiar el nombre
de proyecto selecciona otros volúmenes. Para una instalación nueva, el proyecto y
la red se llaman `cruzness-sonarqube` por defecto; elige una contraseña propia.

```powershell
$compose = "node_modules/@javizuurc/cruzness/scripts/sonar/compose.sonar.local.yml"
docker compose --env-file .env.local -f $compose --project-directory . up -d
```

En `http://localhost:9000`, crea o selecciona el proyecto cuya clave figura
en `sonar.projectKey` de `sonar-project.properties`. Guarda en `.env.local`
un token de usuario `SONARQUBE_MCP_TOKEN` para el MCP y un token de análisis
`SONAR_TOKEN` para el scanner. El MCP admite `SONARQUBE_TOKEN` como respaldo
y conecta a `http://sonarqube:9000` por la red de Compose.

```powershell
docker compose --env-file .env.local -f $compose --project-directory . --profile scan run --rm scanner
```

Para usar otra ruta, pasa el directorio del proyecto a `--project-directory`
y su fichero a `--env-file`. El lanzador también admite esa ruta como primer
argumento. Si cambias `SONAR_NETWORK` en el entorno, el valor de la sesión
prevalece sobre el de `.env.local` en ambos comandos.

### Otras herramientas

`extensions.security.tools.appsec` y `extensions.security.tools.pentest` siguen disponibles para
Snyk, Socket, GitGuardian, Burp o ZAP. Son opcionales; REA siempre está disponible.

### Pentest, opt-in

Estos son ejemplos de servidores configurables, no pasos del agente ni
permisos para ejecutar sus capacidades. `security/pentest` solo revisa
evidencia existente aportada por el usuario; no contacta con el objetivo.

| Servidor | Arranque                                               | Qué aporta                              | Notas                                                                                      |
| -------- | ------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------ |
| `burp`   | Extensión oficial de Burp; `http://127.0.0.1:9876/mcp` | Proxy, historial, repeater e issues     | PortSwigger oficial, GPL-3.0. OpenCode V2 conecta por Streamable HTTP; no hace falta proxy |
| `zap`    | `dtkmn/mcp-zap-server` (Docker/Compose)                | Crawl, escaneo pasivo/activo e informes | No oficial y no afiliado a ZAP. Útil si no hay licencia de Burp; revisar el compose antes  |

`extensions.security.tools.pentest` registra el servidor en OpenCode, pero ninguno de los
dos agentes del paquete puede llamarlo: la denegación por defecto lo bloquea.

Nuclei y similares quedan fuera hasta que exista una necesidad concreta: son
escáneres activos, con más riesgo operativo que valor para un baseline de código.

## Endurecimiento opcional

El paquete no los registra: son plugins de terceros que añades tú en
`opencode.json` (clave `plugins` en V2) con su versión fijada.

| Plugin                           | Versión probada | Qué hace                                                                  | Cuándo usarlo                                                                     |
| -------------------------------- | --------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `opencode-warden`                | `2.2.0`         | Detecta y redacta secretos, bloquea rutas sensibles y deja auditoría      | Recomendado por defecto en V2 (requiere >= 2.0.18)                                |
| `@hamzaabili/opencode-integrity` | `0.1.2`         | Fija plugins, descripciones/esquemas de tools MCP y skills; detecta drift | Recomendado si el baseline se comparte: se commitea `opencode.lock.json`          |
| `opencode-sandbox`               | `0.7.0`         | Sandbox de sistema operativo para `shell`                                 | Solo Linux/macOS. En Windows no está soportado: en `enforce` bloquea los comandos |

Límites que hay que decir en voz alta:

- Warden ejecuta hooks en orden de registro y no puede garantizar que su
  redacción sea la última mutación; el host y el resto de plugins se consideran
  confiables. No es un sandbox.
- `opencode-integrity` en `enforce` es fail-closed para drift de assets, no un
  sandbox; un plugin ya cargado no se descarga hasta reiniciar OpenCode.
- `opencode-injection-guard` queda fuera: solo soporta OpenCode V1.
- HOL Guard y suites antivirus similares se dejan para una evaluación aparte por
  superficie y complejidad, no como dependencia por defecto.

## Skills

`security-review` vive en el baseline core (`skills/security-review/`) porque su
flujo sirve a cualquier proyecto sin activar el paquete. El paquete solo aporta
`threat-model` vendored más 8 externas fijadas en `skills-lock.json`.

| Skill                                | Origen                                                                | Qué aporta                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `threat-model`                       | CruzNess (vendored)                                                   | STRIDE sobre el diff o la arquitectura: activos, límites de confianza, casos de abuso y supuestos. Salida corta y accionable. |
| `differential-review`                | [trailofbits/skills](https://github.com/trailofbits/skills)           | Revisión diferencial de PRs/diffs con foco en seguridad                                                                       |
| `codeql`, `semgrep`, `sarif-parsing` | [trailofbits/skills](https://github.com/trailofbits/skills)           | Análisis estático y parseo de SARIF                                                                                           |
| `supply-chain-risk-auditor`          | [trailofbits/skills](https://github.com/trailofbits/skills)           | Riesgo de cadena de suministro                                                                                                |
| `fp-check`                           | [trailofbits/skills](https://github.com/trailofbits/skills)           | Verificación de falsos positivos                                                                                              |
| `cvss-scoring`                       | [trailofbits/skills](https://github.com/trailofbits/skills)           | Severidad CVSS                                                                                                                |
| `owasp-security`                     | [agamm/claude-code-owasp](https://github.com/agamm/claude-code-owasp) | OWASP Top 10:2025, ASVS 5.0 y seguridad de agentes                                                                            |

`security-review` (core) toma los informes de los escáneres, deduplica, verifica
cada hallazgo contra el código y reporta `fichero:línea`, severidad, OWASP/CWE y
confianza. Funciona sin el paquete; los escáneres son opcionales y solo se usan
si están instalados.

Son dos momentos distintos: revisar código y revisar diseño.
Un tercer wrapper solaparía con `security-review`.

### Externas (lock)

- `skills-lock.json` fija el origen y commit de las 8 externas. Cuando
  `extensions.security.enabled: true`, CruzNess las descarga a
  `.cruzness/cache/extensions/security/` y las registra con el plugin; al
  desactivarlo las desregistra y borra esa caché.
- Las skills no se incluyen en el paquete npm como contenido ni se copian a
  `.agents/skills/`. La primera activación necesita conexión a GitHub y Git
  instalado. Las siguientes reutilizan la caché. Cambiar el flag requiere
  recargar OpenCode.
- La tabla de `REGISTRY.md` se genera desde el lock: no la edites a
  mano. Regenera con `npm run skills:registry`.
- `insecure-defaults` queda fuera: upstream no publica `SKILL.md`
  (solo commands y references).

CC-BY-SA-4.0 obliga a atribución y a compartir igual; si se vendoriza contenido
de Trail of Bits hay que conservar licencia y aviso. Las skills se ejecutan con
permisos completos: el CLI ya muestra el análisis de Socket/Snyk, pero la
revisión final es humana.

## CLI sin MCP

Estos escáneres no llevan servidor MCP. El agente no tiene shell: los ejecutas
tú y le pasas el JSON o SARIF; él deduplica los hallazgos y los verifica contra
el código. Añadir un MCP por cada uno duplicaría herramientas y contexto.

| Herramienta   | Uso                                                    | Licencia   |
| ------------- | ------------------------------------------------------ | ---------- |
| `gitleaks`    | Secretos en el árbol y en el historial de Git          | MIT        |
| `trufflehog`  | Secretos con verificación y historial                  | AGPL-3.0   |
| `osv-scanner` | Dependencias contra OSV.dev                            | Apache-2.0 |
| `checkov`     | IaC: Terraform, Kubernetes, Dockerfile, CloudFormation | Apache-2.0 |
| `semgrep`     | SAST por CLI y reglas propias                          | LGPL-2.1   |
| `trivy`       | Contenedores, IaC, secretos y SBOM por CLI             | Apache-2.0 |
| `codeql`      | Análisis semántico profundo (requiere GHAS/CodeQL)     | MIT (CLI)  |

Elegir uno por categoría: `gitleaks` **o** `trufflehog`; `osv-scanner` **o**
`trivy` para SCA. Ejecutar los dos a la vez solo duplica hallazgos.

## Descartado a propósito

- `semgrep/mcp` como repo independiente: está archivado y el servidor se mudó al
  binario `semgrep`.
- Un MCP para `gitleaks` o `osv-scanner`: no hay servidor oficial y el CLI ya
  devuelve JSON estable.
- Activar todos los SaaS a la vez: solapan categorías y multiplican cuentas.
- Dejar que el LLM sea el único escáner: no es reproducible ni auditable.

## Estado y límites

- El paquete está implementado. Al activarlo registra los dos agentes, la skill
  vendored y las 8 externas desde la caché; SonarQube es opt-in y los escáneres extra
  solo si los declaras. No instala binarios.
- Las skills externas se descargan del lock con revisión humana previa;
  `insecure-defaults` sigue fuera porque upstream no publica `SKILL.md`.
- SonarQube (opt-in), Snyk, Socket, GitGuardian y Semgrep no se prueban en CI: son
  servicios o binarios externos. Los tests cubren configuración, registro,
  permisos y el contenido de agentes y skills.
- Los permisos de estos agentes se registran en OpenCode con denegación por
  defecto. No son un sandbox para los procesos de los conectores ni sustituyen
  las políticas del runtime.
