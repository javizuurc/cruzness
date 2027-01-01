# Paquete frontend (opcional)

Implementa el [contrato de paquetes de extensiÃ³n](../../ARCHITECTURE.md#04-extension-packages);
este documento solo cubre lo especÃ­fico de frontend.

## Activar (todo el bloque, un booleano)

En `cruzness.yml`:

```yaml
extensions:
  frontend:
    enabled: true
```

### Por agente (`extensions.frontend.tools`)

Sin `extensions.frontend.tools` se registran Blood Browser, `imagetooling`,
`playwright`, `storybook`, `open-pencil` y `osp-marketing-tools`.
`chrome-devtools` es opcional.
Para aÃ±adir MCPs propios, declÃ¡ralos bajo el Ãºnico rol `frontend`:

```yaml
extensions:
  frontend:
    enabled: true
    tools:
      frontend:
        - name: my-seo
          type: remote
          url: https://example.test/mcp
        - name: my-analytics
          type: remote
          url: https://example.test/mcp
```

El rol `frontend` admite una definiciÃ³n o una lista.

Los grupos anteriores `tools.ui`, `tools.seo` y `tools.analytics` siguen siendo
válidos y conservan sus nombres de servidor. Todos los MCP habilitados de esos
grupos pasan al mismo agente, que también puede editar. Usa `frontend/frontend`
en lugar de `frontend/ui`, `frontend/seo` y `frontend/analytics`. Con el router
activado, CruzNess elige el modelo para cada tarea delegada.

## Agente Ãºnico

`frontend/frontend` reÃºne UI, SEO y analytics con todas las herramientas del
paquete: no hay especialistas separados ni MCPs disjuntos.

| Agente              | Fichero                                  | MCPs                                                                                                                                     | Skills                                                                                                                                    |
| ------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/frontend` | `extensions/frontend/agents/frontend.md` | `blood-browser`, `playwright`, `imagetooling`, `storybook`, `open-pencil`, `osp-marketing-tools` y los MCPs que declares bajo `frontend` | `frontend-design`, `design-taste-frontend`, `impeccable`, `make-interfaces-feel-better`, `transitions-dev`, `transitions-polish`, GSAP x8 |

`modern-web-guidance`, Impeccable, GSAP y Transitions son skills incluidas en
este paquete y se registran solo cuando `extensions.frontend.enabled` es `true`.
`modern-web-guidance` es obligatoria primero en cualquier tarea HTML/CSS o JS
de cliente.

## MCPs

Los MCPs integrados se cargan sin declararlos en `extensions.frontend.tools`.

| Servidor              | Rol                                       | Notas                                                                                                                                                                                |
| --------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `blood-browser`       | `frontend` (navegación y capturas)        | Predeterminado. Requiere Unix y funciona sin Chromium.                                                                                                                               |
| `playwright`          | `frontend` (automatización)               | Controla Blood Browser mediante CDP. Para desactivarlo, usa `playwright: { enabled: false }` en `extensions.frontend`.                                                               |
| `chrome-devtools`     | `frontend` (rendimiento y trazas)         | Opcional: `chrome-devtools: { enabled: true }` en `extensions.frontend`. Requiere Chrome estable.                                                                                    |
| `imagetooling`        | `frontend` (transformaciÃ³n de imagen)    | por defecto monta el proyecto en `/workspace`; se puede sustituir o desactivar en `extensions.frontend.imagetooling`                                                                 |
| `storybook`           | `frontend` (componentes y documentaciÃ³n) | CruzNess arranca `storybook-mcp` como proceso local; Storybook debe estar sirviendo su Ã­ndice en `http://localhost:6006/index.json`. El MCP puede descargar Chromium la primera vez. |
| `open-pencil`         | `frontend` (diseÃ±o visual)               | CruzNess arranca `@open-pencil/mcp` con `npx`; requiere tener OpenPencil abierto con un documento cargado.                                                                           |
| `osp-marketing-tools` | `frontend` (keywords, contenido)          | siempre puesto con el frontend, vÃ­a Docker (`mcp/osp_marketing_tools`). El agente Ãºnico lo usa.                                                                                     |

`sonarqube` se habilita de forma opcional desde el [paquete security](../security/README.md).
`docker` (infra genÃ©rica) y `brag` (skill de vÃ­deo) siguen fuera del paquete.

OpenCode deniega las herramientas por defecto al agente. `frontend/frontend`
puede leer, buscar y editar en el proyecto y cargar skills. Accede a todos los
MCP del paquete y a los que definas. No tiene shell, delegaciÃ³n, Code Mode ni
acceso implÃ­cito a los MCP globales.

### Blood Browser

Blood Browser es el navegador predeterminado en Unix. Ejemplo explícito con
valores predeterminados:

```yaml
extensions:
  frontend:
    enabled: true
    blood-browser:
      enabled: true
      backend: npx
      command: ["npx"]
      version: "0.1.14"
      # port: 4321 # opcional; debe estar libre, si se omite se asigna automáticamente
```

Usa `enabled: false` o `disabled: true` para desactivarlo. `backend` admite
`npx` (predeterminado), `local` o `docker`. `command` es un array de prefijo y
por defecto es `["npx"]`, `["blood-browser"]` o `["docker"]`, respectivamente.
`version` debe ser exacta y por defecto es `0.1.14`. `port` es un entero
opcional que debe estar libre; si se omite, se elige automáticamente. Este
puerto corresponde al MCP directo.
Usa `backend: docker` en Alpine/musl: ejecuta la imagen oficial versionada,
requiere Docker CLI y daemon accesibles, publica el MCP solo en `127.0.0.1` y
elimina el contenedor al cerrar.

Playwright MCP se ejecuta con `npx` y controla otra instancia de Blood Browser
por CDP autenticado en un puerto automático. Hereda `backend`, `command` y
`version`. Cada instancia mantiene sus propias pestañas. Desactivar
`blood-browser` desactiva también Playwright.

CruzNess adapta el MCP stdio a `serve --mcp` en `127.0.0.1` y usa un token
aleatorio efímero. Comprueba la disponibilidad antes de conectar, limita los
reinicios tras un fallo (se pierden las pestañas abiertas) y limpia el proceso
al cerrar. Las herramientas disponibles son `goto`, `tabs`, `tree` y
`screenshot`. No reproduce audio ni vídeo y los sitios que bloquean bots pueden
rechazarlo. Abre solo sitios de confianza en máquinas con secretos. En Windows,
ejecuta CruzNess dentro de un entorno Unix como WSL. El backend `npx` necesita
glibc en Linux; Alpine/musl requiere `backend: docker`.

### Imagetooling

Omite `extensions.frontend.imagetooling` para usar la imagen pÃºblica
`ghcr.io/javizuurc/imagetooling:latest` con el protocolo `2026-07-28`, o usa
`imagetooling: { enabled: false }` para desactivarla. Para sustituirla, define
un servidor local en esa misma clave.
El nombre `imagetooling` estÃ¡ reservado y no se admite en `tools.frontend`.

Ejemplo con Docker si tienes una imagen local `imagetooling:legacy`:

```yaml
extensions:
  frontend:
    enabled: true
    imagetooling:
      type: local
      protocol: legacy
      command:
        - docker
        - run
        - -i
        - --rm
        - --workdir
        - /workspace
        - --mount
        - "type=bind,src=__PROJECT_DIRECTORY__,dst=/workspace"
        - imagetooling:legacy
```

Con un servicio `imagetooling` de Docker Compose, configura el montaje en
`compose.yaml` y sustituye `command` por:

```yaml
command: ["docker", "compose", "run", "--rm", "-T", "imagetooling"]
```

Cada elemento de `command` es un argumento. CruzNess sustituye
`__PROJECT_DIRECTORY__` por la ruta del proyecto. `protocol` admite `legacy`,
`auto` y `2026-07-28`. Puedes indicar `cwd` y un mapa `environment` de cadenas.

## Cada usuario define lo suyo

Todo valor de usuario (claves API, identidad de analytics, rutas locales,
pareados) vive en su entorno y no se commitea:

- Puedes guardar valores en `.env.local` (ignorado por Git), pero CruzNess
  no carga ese fichero automÃ¡ticamente. Proporciona las credenciales al
  proceso de OpenCode o autentica cada servidor segÃºn sus instrucciones.
- CruzNess pasa las definiciones personalizadas a OpenCode sin comprobar
  credenciales. Si el servidor no debe conectarse, aÃ±ade `disabled: true`.

## Skills

- `skills-lock.json` fija el origen y commit de las 15 skills del paquete.
  Cuando `extensions.frontend.enabled: true`, CruzNess las descarga a
  `.cruzness/cache/extensions/frontend/` y las registra con el plugin; al
  desactivarlo las desregistra y borra esa cachÃ©.
- Las skills no se incluyen en el paquete npm ni se copian a `.agents/skills/`.
  La primera activaciÃ³n necesita conexiÃ³n a GitHub y Git instalado. Las
  siguientes reutilizan la cachÃ©. Cambiar el flag requiere recargar OpenCode.

`.agents/skills/` estÃ¡ ignorado por Git porque es salida generada. Una skill
propia del proyecto va en `skills/` (raÃ­z) o se aÃ±ade al baseline.

## Vista de Google Trends

Inicia la vista local con `node extensions/frontend/google-trends/server.mjs` o, tras instalar CruzNess, `npx cruzness-google-trends`. Abre `http://127.0.0.1:4310`; puedes cambiar el puerto con `PORT` o `--port`.

La consulta usa endpoints de widgets no oficiales y no documentados de Google Trends. No requiere clave API ni ofrece SLA; puede sufrir límites de peticiones, respuestas 403 o cambios incompatibles. Requiere internet saliente. Los valores 0–100 son relativos al pico del periodo y zona elegidos, no volumen absoluto de búsquedas. Se admiten hasta cinco términos y la integración puede dejar de funcionar si Google modifica esos endpoints.
