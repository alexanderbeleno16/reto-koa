# KOA Verify

Aplicación web de validación de identidad desarrollada para un reto técnico. El
flujo captura una selfie en vivo, permite capturar o cargar la fotografía de un
documento y compara ambos rostros mediante CompreFace.

> **Alcance:** es un prototipo funcional y autohospedado. Las comprobaciones del
> navegador ayudan a encuadrar la captura, pero no implementan prueba de vida ni
> constituyen una validación absoluta de identidad.

## Inicio rápido: despliegue 100 % Docker

### Requisitos

- Docker Desktop con Docker Compose v2.
- Al menos **6 GiB** asignados a Docker; se recomiendan **8 GiB**.
- Un navegador con cámara. En local, ingrese por `127.0.0.1` o `localhost`.

Node.js, Python y CompreFace no deben instalarse en el equipo para ejecutar el
despliegue Docker.

### 1. Preparar la configuración

Desde la raíz del repositorio:

```powershell
Copy-Item .env.example .env
```

Edite `.env` y asigne un valor único a
`COMPREFACE_POSTGRES_PASSWORD`. Deje `COMPREFACE_API_KEY` vacío durante el
primer aprovisionamiento.

Valide la composición antes de crear contenedores:

```powershell
docker compose config --quiet
```

### 2. Aprovisionar CompreFace por primera vez

Inicie únicamente el perfil de configuración:

```powershell
docker compose --profile setup up -d --wait --wait-timeout 180 compreface-fe
```

Abra `http://127.0.0.1:18000` —puerto predeterminado; si modificó
`COMPREFACE_SETUP_PORT`, use ese valor— y complete estos pasos:

1. Cree la primera cuenta local.
2. Cree una aplicación, por ejemplo `KOA Verify`.
3. Agregue un servicio de tipo **VERIFICATION**.
4. Copie la API key generada.
5. Guárdela en `COMPREFACE_API_KEY` dentro de `.env`.

La cuenta se crea desde la interfaz de CompreFace. El proyecto no requiere
variables `COMPREFACE_ADMIN_EMAIL` ni `COMPREFACE_ADMIN_PASSWORD`.

### 3. Iniciar la aplicación

Detenga la interfaz de aprovisionamiento y levante el stack:

```powershell
docker compose --profile setup stop compreface-fe
docker compose up -d --build --wait --wait-timeout 180
```

Compruebe el estado y la ruta pública:

```powershell
docker compose ps --format "table {{.Service}}\t{{.State}}\t{{.Health}}\t{{.Publishers}}"
curl.exe --max-time 5 --fail --silent --show-error http://127.0.0.1:8080/api/v1/health
```

La aplicación queda disponible, con `APP_PORT=8080`, en:

```text
http://127.0.0.1:8080
```

En ejecuciones posteriores, si `.env` y el volumen de PostgreSQL se conservan,
solo se necesita:

```powershell
docker compose up -d --build --wait --wait-timeout 180
```

### 4. Detener sin perder la configuración

```powershell
docker compose --profile setup down --timeout 60 --remove-orphans
```

No agregue `--volumes` al comando habitual. La siguiente variante es un
**reinicio destructivo**: elimina la cuenta, las aplicaciones, los servicios y
las claves almacenadas por CompreFace.

```powershell
docker compose --profile setup down --timeout 60 --volumes --remove-orphans
```

## Servicios y exposición

En el perfil de ejecución predeterminado, solo Nginx publica un puerto del
host. El perfil opcional `setup` agrega como única excepción la interfaz de
CompreFace, enlazada exclusivamente a loopback. FastAPI y los demás servicios
biométricos se mantienen dentro de redes Docker privadas.

| Servicio | Responsabilidad | Exposición |
| --- | --- | --- |
| `web` | Angular compilado, Nginx y gateway `/api/` | `${APP_PORT:-8080}:80` |
| `api` | Validación de entrada y orquestación en FastAPI | Solo redes Docker |
| `compreface-core` | Detección facial y generación de embeddings | Interna, puerto 3000 |
| `compreface-api` | API de verificación de CompreFace | Interna |
| `compreface-admin` | Administración de aplicaciones y servicios | Interna |
| `compreface-postgres-db` | Persistencia interna de CompreFace | Volumen `postgres-data` |
| `compreface-fe` | Interfaz de aprovisionamiento | Perfil `setup`, solo `127.0.0.1:${COMPREFACE_SETUP_PORT:-18000}` |

`APP_PORT` controla el gateway y usa `8080` por defecto.
`COMPREFACE_SETUP_PORT` controla la excepción local de aprovisionamiento y usa
`18000` por defecto.

Las redes cumplen funciones separadas:

- `app`: comunicación entre Nginx y FastAPI.
- `compreface-internal`: comunicación privada entre FastAPI y CompreFace;
  está marcada como `internal`.
- `compreface-setup-edge`: acceso temporal y local a la interfaz de
  aprovisionamiento.

## Flujo funcional

1. **Selfie:** solicita permiso de cámara, orienta el encuadre y captura el
   rostro.
2. **Tipo de documento:** permite elegir cédula, carné o licencia de conducción.
3. **Documento:** permite capturar o cargar una imagen, corregir su orientación
   y comprobar que contiene un rostro.
4. **Resultado:** envía las imágenes a FastAPI y muestra coincidencia,
   no coincidencia, porcentaje de similitud o un error normalizado. Ante un
   fallo técnico, conserva las capturas para permitir un reintento explícito.

Las capturas permanecen en memoria en Angular y se envían únicamente al
comenzar el paso 4. Reiniciar el flujo o recargar la página las descarta.

## Arquitectura

```mermaid
flowchart LR
    B["Browser"] --> N["Nginx + Angular"]
    N -->|"/api"| A["FastAPI"]
    A --> O["OpenCV quality adapter"]
    A --> C["CompreFace verification API"]
    C --> P[("PostgreSQL interno de CompreFace")]
```

### Responsabilidades por límite

| Límite | Responsabilidad |
| --- | --- |
| **Angular** | Cámara, guía local, estado transitorio y máquina del flujo de cuatro pasos. Usa MediaPipe con un modelo BlazeFace local para orientación visual; no decide la identidad. |
| **Nginx** | Sirve la SPA y actúa como único gateway público para `/api/`. |
| **FastAPI** | Limita y valida el multipart, ejecuta el caso de uso y normaliza los errores. |
| **OpenCV** | Decodifica de forma acotada, normaliza orientación, valida dimensiones, iluminación y nitidez, y re-encodea la imagen sin sus metadatos originales. |
| **CompreFace** | Ejecuta la comparación facial 1:1 detrás de un adaptador HTTP con timeouts y límites. |
| **PostgreSQL** | Persiste el estado, la configuración y los datos operativos internos del proveedor en el volumen `postgres-data`. `SAVE_IMAGES_TO_DB=false` deshabilita el guardado de las imágenes de entrada. |

El caso de uso de FastAPI depende de puertos pequeños para validación de imagen
y comparación facial. OpenCV y HTTPX/CompreFace son adaptadores sustituibles.
No se agregaron repositorios, ORM ni capas de persistencia propias porque el
reto no contiene un caso de uso que las justifique.

El trabajo de OpenCV se ejecuta fuera del event loop. La llamada biométrica
tiene un deadline total y no se reintenta automáticamente: repetir inferencias
no es una operación que el sistema pueda asumir como idempotente.

## Tecnologías

| Área | Tecnología |
| --- | --- |
| Frontend | Angular 22, TypeScript, componentes standalone, signals y RxJS |
| Guía de captura | MediaPipe Tasks Vision y BlazeFace short-range empaquetados localmente |
| Backend | Python 3.12, FastAPI, Pydantic y HTTPX |
| Imágenes | OpenCV headless, NumPy y Pillow |
| Comparación facial | CompreFace 1.2.0 |
| Entrega | Docker Compose y Nginx |
| Calidad | Vitest, pytest, Ruff y mypy |

### CompreFace: modelo y componentes internos

El repositorio fija las imágenes de **CompreFace 1.2.0** por versión y digest.
La distribución separa interfaz, administración, API, núcleo de inferencia y
PostgreSQL. De acuerdo con la
[matriz oficial de builds de CompreFace](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/custom-builds/README.md),
el build CPU predeterminado utiliza **MTCNN** para detección y
**FaceNet `20180402-114759`** para reconocimiento. El núcleo integrado reportó
los plugins `facenet.FaceDetector` y `facenet.Calculator`.

[FaceNet](https://openaccess.thecvf.com/content_cvpr_2015/html/Schroff_FaceNet_A_Unified_2015_CVPR_paper.html)
representa un rostro como un embedding numérico; la verificación 1:1 compara
los embeddings de la selfie y del documento. CompreFace también publica builds
opcionales basados en MobileFaceNet/ArcFace y ArcFace-R100 para CPU o GPU.

La API Java valida la clave y coordina la verificación, el núcleo carga y
ejecuta los modelos, y el servicio administrativo gestiona aplicaciones y
servicios. La descripción oficial está disponible en
[Architecture and scalability](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/docs/Architecture-and-scalability.md)
y en la documentación del
[servicio de verificación](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/docs/Face-services-and-plugins.md#face-verification).

### Por qué consume recursos

CompreFace no es una sola librería embebida: ejecuta varios contenedores y
procesos. El consumo proviene principalmente de:

1. cargar los modelos neuronales y ejecutar detección más embeddings;
2. mantener dos aplicaciones JVM independientes, API y administración;
3. operar PostgreSQL y la red de servicios;
4. ejecutar dos procesos uWSGI en el núcleo para atender inferencias.

`API_JAVA_OPTS=-Xmx4g` y `ADMIN_JAVA_OPTS=-Xmx1g` son límites máximos de heap,
no memoria reservada de forma permanente.

El [spike reproducible](docs/compreface-spike.md) realizado para este proyecto
midió aproximadamente **4,59 GiB** en reposo y **4,75 GiB** de pico durante una
verificación; el núcleo representó cerca de **3,54 GiB**. Estas cifras son
evidencia de ese equipo y esa ejecución, no requisitos universales.

### Por qué se eligió

La razón principal fue **reducir el tiempo de desarrollo dentro del plazo
limitado del reto técnico**. CompreFace ya proporciona detección, embeddings,
comparación 1:1, API REST, administración de servicios y autenticación mediante
API key. Esto permitió concentrar el esfuerzo en el flujo, la validación, la
privacidad y la experiencia de usuario, en lugar de construir una plataforma
biométrica desde cero.

Es una decisión pragmática para el prototipo, no una afirmación de que sea la
única o la mejor opción para producción. El adaptador de FastAPI permite
reemplazar el motor sin trasladar detalles del proveedor al caso de uso.

### Alternativas gratuitas y autohospedadas

| Alternativa | Ventaja | Trabajo adicional |
| --- | --- | --- |
| [DeepFace](https://github.com/serengil/deepface) | Ofrece `verify`, varios modelos/detectores y una API Docker. | El equipo debe endurecer la API, definir límites, errores, observabilidad y revisar la licencia de cada modelo envuelto. |
| [InsightFace](https://github.com/deepinsight/insightface) | ONNX Runtime, opciones CPU/GPU y control detallado del pipeline. | Exige implementar detección, alineación, embeddings, comparación y calibración. El código es MIT, pero los modelos preentrenados tienen condiciones distintas que deben revisarse. |
| [OpenCV YuNet + SFace](https://docs.opencv.org/4.x/d0/dd4/tutorial_dnn_face.html) | Menos contenedores y posible integración directa con el backend actual. | No incluye administración, API keys ni operación lista; el equipo asume todo el límite biométrico. |

Las licencias del código, los modelos preentrenados y sus datasets deben
evaluarse por separado antes de cualquier uso comercial.

## API

Nginx publica únicamente las rutas bajo `/api/`. FastAPI mantiene `/docs` y
`/openapi.json` en su servicio interno, pero no se exponen por el gateway.

### `GET /api/v1/health`

Comprueba exclusivamente la **liveness de FastAPI**:

```json
{"status":"ok"}
```

Una respuesta correcta no demuestra que CompreFace esté aprovisionado ni listo
para verificar.

### `POST /api/v1/verifications`

Recibe `multipart/form-data` con exactamente estos campos:

| Campo | Contrato |
| --- | --- |
| `selfie` | Imagen JPG o PNG |
| `document` | Imagen JPG o PNG |
| `document_type` | `cedula`, `carne` o `licencia-conduccion` |

Respuesta normalizada:

```json
{
  "outcome": "match",
  "similarity": 0.918,
  "threshold": 0.5,
  "document_type": "cedula"
}
```

- `outcome`: `match` o `no_match`.
- `similarity` y `threshold`: valores entre 0 y 1.

Los errores usan una forma estable:

```json
{
  "detail": {
    "code": "face_not_detected",
    "message": "No se detectó un rostro utilizable.",
    "retryable": false
  }
}
```

| HTTP | Categoría |
| ---: | --- |
| 400 | Multipart o campos inválidos |
| 413 | Solicitud o archivo demasiado grande |
| 415 | Formato no compatible |
| 422 | Imagen inválida, baja calidad o rostro no utilizable |
| 502 | Respuesta inválida del proveedor |
| 503 | CompreFace no configurado, no disponible o con autenticación fallida |

La forma y los estados del proveedor no se exponen directamente al navegador.

## Configuración

`.env.example` es la referencia versionada. Copie su contenido a `.env`; este
último archivo está ignorado por Git y no debe publicarse.

| Grupo | Variables principales | Valores predeterminados |
| --- | --- | --- |
| Puertos | `APP_PORT`, `COMPREFACE_SETUP_PORT` | `8080`, `18000` |
| Secretos | `COMPREFACE_API_KEY`, `COMPREFACE_POSTGRES_PASSWORD` | Sin valor |
| Decisión | `COMPREFACE_SIMILARITY_THRESHOLD`, `COMPREFACE_DETECTOR_PROBABILITY_THRESHOLD` | `0.5`, opcional |
| Timeouts | `COMPREFACE_CONNECT_TIMEOUT_SECONDS`, `COMPREFACE_READ_TIMEOUT_SECONDS`, `COMPREFACE_WRITE_TIMEOUT_SECONDS`, `COMPREFACE_POOL_TIMEOUT_SECONDS`, `COMPREFACE_TOTAL_DEADLINE_SECONDS` | 5 s, 15 s, 15 s, 5 s, 20 s |
| Tamaños | `VERIFICATION_MAX_FILE_BYTES`, `VERIFICATION_MAX_REQUEST_BYTES`, `COMPREFACE_MAX_RESPONSE_BYTES` | 5 MiB, 11 MiB, 256 KiB |
| Dimensiones | `VERIFICATION_MAX_LONG_SIDE`, `VERIFICATION_MAX_SHORT_SIDE`, `VERIFICATION_MAX_PIXELS` | 1920, 1080, 2.073.600 px |
| Calidad | `VERIFICATION_ANALYSIS_WIDTH`, `VERIFICATION_MINIMUM_LUMINANCE`, `VERIFICATION_MAXIMUM_LUMINANCE`, `VERIFICATION_MINIMUM_SHARPNESS` | 160, 65, 220, 120 |

Consideraciones:

- `COMPREFACE_POSTGRES_PASSWORD` debe ser único y no predeterminado.
- Una API key vacía permite aprovisionar y consultar liveness, pero la
  verificación responde `compreface_unconfigured`.
- El umbral `0.5` es provisional. Debe calibrarse con datos representativos y
  consentidos, documentando falsos positivos y falsos negativos.
- Los límites de Nginx y FastAPI deben mantenerse sincronizados al modificarlos.
- La API key permanece exclusivamente en el backend.

## Pruebas

Las pruebas ejecutadas directamente en el host necesitan una instalación
inicial de dependencias. Este paso no forma parte del despliegue Docker:

```powershell
# Frontend
Set-Location apps/web
npm.cmd ci
Set-Location ../..

# Backend
Set-Location apps/api
uv sync --python 3.12.11 --all-groups
Set-Location ../..
```

El verificador del repositorio ejecuta comandos deterministas y valida las
versiones fijadas. Desde la raíz:

```powershell
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode web
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode api
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode gateway
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode full
```

| Modo | Cobertura |
| --- | --- |
| `web` | Vitest y build de producción de Angular |
| `api` | Ruff, mypy estricto y pytest |
| `gateway` | Build, arranque, smoke de `/api/v1/health` y limpieza acotada |
| `full` | Web, API y gateway |

`gateway` debe ejecutarse con `api` y `web` detenidos, porque el verificador es
responsable de su ciclo de vida. La verificación normal de API no depende de
Docker; el smoke del gateway sí.

Comandos directos:

```powershell
# apps/web
npm.cmd run test:ci
npm.cmd run build

# apps/api
uv run --frozen --no-sync ruff check .
uv run --frozen --no-sync mypy app
uv run --frozen --no-sync pytest
```

El proyecto no define targets Angular `lint` ni `e2e`; no deben asumirse.

Para desarrollo local se requieren Node.js `22.22.3`, npm `10.9.8`, uv
`0.8.17` y CPython `3.12.11`. Los lockfiles son
`apps/web/package-lock.json` y `apps/api/uv.lock`.

## Seguridad, privacidad y limitaciones

- Angular conserva las capturas únicamente en memoria; no las persiste.
- FastAPI procesa imágenes de forma acotada y no conserva archivos ni
  embeddings.
- CompreFace se ejecuta con `SAVE_IMAGES_TO_DB=false`.
- No deben registrarse imágenes, cuerpos multipart, embeddings, API keys,
  credenciales ni respuestas crudas del proveedor.
- MediaPipe, iluminación y nitidez son guía de captura, no prueba de vida.
- El porcentaje de similitud es una señal del modelo, no prueba absoluta de
  identidad.
- El API corre como usuario no root. La imagen web usa Nginx estándar y no se
  declara como no root; las imágenes de proveedor se mantienen aisladas en la
  red interna.
- `GET /api/v1/health` es liveness de FastAPI, no readiness agregada.
- La disponibilidad de cámara depende del navegador, permisos del sistema,
  autoplay, decodificación y rendimiento del dispositivo.
- Para producción aún se requieren HTTPS, consentimiento y política de
  retención, calibración biométrica, análisis legal/licencias, observabilidad
  segura, gestión de secretos y una comprobación agregada de readiness.

## Herramientas de IA utilizadas durante el desarrollo

> Estas herramientas apoyaron diseño, implementación y verificación. No forman
> parte del runtime, no comparan rostros y no son necesarias para desplegar o
> evaluar la aplicación.

| Herramienta | Uso verificado en el proyecto |
| --- | --- |
| **Google Stitch** | Definió la dirección visual KOA Verify: paleta, tipografía, jerarquía, flujo de cuatro pasos y referencias responsive. Las capturas en [`docs/design/stitch/`](docs/design/stitch/) son evidencia de diseño, no código ni imágenes de producción. |
| **Gentle AI** | Ayudó a organizar trabajo acotado, aplicar las reglas del repositorio y separar implementación, revisión independiente y verificación. También generó el índice local de Skills. |
| **Engram** | Conservó decisiones de arquitectura, errores, correcciones y resúmenes técnicos entre sesiones. No interviene en el flujo biométrico. |
| **MCPs** | Ofrecieron acceso controlado a herramientas especializadas: Angular CLI para contexto y buenas prácticas, CodeGraph para símbolos y radio de impacto, Stitch para diseño y navegador para validaciones de interfaz. |
| **Skills del proyecto** | Definieron contratos específicos para Angular, FastAPI, biometría, cámara, Compose y verificación, evitando aplicar recomendaciones genéricas sin contrastarlas con el repositorio. |
| **Agentes especializados** | Separaron exploración, implementación, revisión en contexto fresco y verificación. La separación redujo sesgo de confirmación y exigió evidencia ejecutable antes de aceptar cambios. |

### Skills y Skill Registry

Las instrucciones autoritativas están versionadas en `.agents/skills/`:

- `reto-koa-angular-frontend`
- `reto-koa-fastapi-backend`
- `reto-koa-biometric-verification`
- `reto-koa-camera-e2e`
- `reto-koa-compose-delivery`
- `reto-koa-verify-change`

`.atl/skill-registry.md` es un índice local regenerable creado por Gentle AI.
Está excluido de Git porque contiene rutas dependientes del equipo; cada
`SKILL.md` versionado continúa siendo la fuente de verdad.

### Agentes y principios SDD

El entorno ofrece agentes para fases de Spec-Driven Development: exploración,
propuesta, especificación, diseño, tareas, implementación y verificación. En
este reto se aplicó el principio de separar alcance, diseño, ejecución y
revisión, además de agentes especializados para correcciones y auditorías.

No se versionó un ciclo formal OpenSpec/SDD completo. Por tanto, los artefactos
auditables son el código, las pruebas, los archivos `AGENTS.md`, las Skills y
la evidencia visual de Stitch; no se presenta SDD como una dependencia ni como
un proceso formal completado.

La IA se trató como herramienta de apoyo. Las decisiones de arquitectura, los
criterios de aceptación y la aprobación final permanecieron bajo control del
desarrollador, y los resultados relevantes se contrastaron con el repositorio,
documentación primaria y pruebas ejecutables.

El flujo de trabajo prohíbe incorporar imágenes biométricas, embeddings,
credenciales, API keys, cuerpos multipart o respuestas crudas de CompreFace en
prompts, memorias o documentación.

## Referencias técnicas

- [CompreFace 1.2.0](https://github.com/exadel-inc/CompreFace/releases/tag/v1.2.0)
- [Arquitectura oficial de CompreFace](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/docs/Architecture-and-scalability.md)
- [Builds y modelos de CompreFace](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/custom-builds/README.md)
- [API REST de verificación](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/docs/Rest-API-description.md#face-verification-service)
- [Paper FaceNet](https://openaccess.thecvf.com/content_cvpr_2015/html/Schroff_FaceNet_A_Unified_2015_CVPR_paper.html)
- [Angular Style Guide](https://angular.dev/style-guide)
- [Evidencia del spike de CompreFace](docs/compreface-spike.md)
- [Referencia visual de Google Stitch](docs/design/stitch/)
