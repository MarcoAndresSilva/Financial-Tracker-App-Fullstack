# 🏗️ Guía de Arquitectura y Construcción

Esta sección sirve como un diario de desarrollo y una guía de arquitectura detallada para el proyecto "Financial Tracker App". Documenta las decisiones clave, la estructura y los conceptos implementados en cada paso.

### **Paso 1: Configuración del Entorno de Desarrollo con Docker**

- **Objetivo:** Crear un entorno local reproducible con Docker Compose para el backend de NestJS (`api`) y la base de datos PostgreSQL (`db`).
- **Componentes Clave:**
  - `Dockerfile`: Se utiliza un `Dockerfile` multi-etapa para construir una imagen de producción optimizada.
    - **Flujo de Build con Prisma:** Es crucial que el script `build` en `package.json` ejecute `prisma generate` _antes_ de `nest build`. Además, la etapa final `production` del Dockerfile debe copiar la carpeta `node_modules` desde la etapa `build` (no desde la de `dependencies`) para asegurar que el cliente de Prisma ya generado se incluya en la imagen final. Esto previene errores de inicialización de Prisma en tiempo de ejecución.
  - `docker-compose.yml`: Orquesta los servicios `api` y `db`.
    - **Comunicación:** Los servicios se comunican a través de una red bridge personalizada, permitiendo que la API se conecte a la base de datos usando el nombre de servicio `db` como hostname.
    - **Persistencia de Datos:** Se utiliza un volumen nombrado de Docker (`pgdata`) para asegurar que los datos persistan.
    - **Variables de Entorno:** Se utiliza la directiva `env_file` para inyectar variables (como `JWT_SECRET`) desde un archivo `.env` al contenedor, y la directiva `environment` para definir o sobrescribir variables específicas del entorno Docker (como `DATABASE_URL`).

### **Paso 2: Integración de Prisma, Migraciones y Conexión a NestJS**

- **Objetivo:** Conectar la API a la base de datos, definir el modelo `User` inicial y crear la tabla correspondiente mediante migraciones, integrando Prisma de forma robusta en NestJS.
- **Componentes Clave:**
  - **ORM:** Se eligió Prisma por su seguridad de tipos (type-safety) y su moderna API de cliente.
  - `prisma/schema.prisma`: Es la **única fuente de verdad** para el esquema de la base de datos.
  - **Migraciones:** El comando `npx prisma migrate dev` genera y aplica migraciones SQL, manteniendo un historial versionado de los cambios del esquema.
  - **Integración con NestJS:** Se creó un `PrismaService` y `PrismaModule` dedicados para encapsular la lógica de conexión a la base de datos y hacerla disponible para inyección de dependencias en toda la aplicación.

### **Paso 3: Módulo de Autenticación (Registro y Login con JWT)**

- **Objetivo:** Implementar un flujo de autenticación completo, permitiendo a los usuarios registrarse, iniciar sesión y recibir un `access_token` (JWT) para futuras peticiones.
- **Flujo de `signin` y `signup`:** Se implementaron los endpoints `POST /auth/signup` y `POST /auth/signin` siguiendo el patrón de NestJS: `Controller` -> `Service` -> `DTO`. Se utiliza `bcrypt` para el hasheo y comparación de contraseñas, y `JwtService` para la generación de tokens.
- **Decisiones de Arquitectura Clave:**
  - **Carga Asíncrona de Módulos (Patrón Profesional):** Para evitar "race conditions" con las variables de entorno, el `JwtModule` se registra de forma asíncrona (`registerAsync`) en el `AuthModule`. Se utiliza una `useFactory` que depende del `ConfigService` para garantizar que el `JWT_SECRET` se lee solo después de que ha sido cargado por el `ConfigModule`.

### **Paso 4: Protección de Rutas con Estrategia JWT y Guards**

- **Objetivo:** Utilizar el `access_token` para proteger rutas, implementando un endpoint de ejemplo `GET /users/me`.
- **Componentes Clave y Conceptos:**
  - **La Estrategia de Passport (`JwtStrategy`):** Una clase que encapsula la lógica para validar un JWT. Extrae el token de la cabecera `Authorization`, verifica su firma y valida el payload (ej. comprobando que el usuario todavía existe en la BBDD). El valor que retorna el método `validate` es inyectado por NestJS en `req.user`.
  - **El Guardián (`@UseGuards(AuthGuard('jwt'))`):** Un decorador de NestJS que intercepta las peticiones y ejecuta la estrategia de autenticación especificada. Si la estrategia tiene éxito, permite el paso; si no, devuelve un error `401 Unauthorized`.
  - **Decorador Personalizado (`@GetUser`):** Para evitar la dependencia de Express (`@Req`) y mejorar la legibilidad, se creó un decorador personalizado. Este encapsula la lógica de `request.user`, permitiendo inyectar directamente el objeto de usuario (`@GetUser() user: User`) o una de sus propiedades (`@GetUser('email') email: string`) en los controladores de forma type-safe.

### **Paso 5: Diseño del Esquema de Datos Multi-Cartera**

- **Objetivo:** Evolucionar el modelo de datos de un sistema de finanzas personales a uno que soporte múltiples carteras (`Wallets`) por usuario, permitiendo espacios de trabajo tanto privados como compartidos.
- **Modelo de Datos Implementado:**
  - **`Wallet`:** El núcleo del sistema. Puede ser de tipo `PERSONAL` o `SHARED`.
  - **`User` y `WalletMembership`:** Se implementa una relación **muchos-a-muchos** entre `User` y `Wallet` a través de una tabla intermedia `WalletMembership`. Esto permite que un usuario pertenezca a múltiples carteras y que una cartera tenga múltiples miembros, con roles definidos (`OWNER`, `MEMBER`).
  - **`Category` y `Subcategory`:** Ahora están vinculadas directamente a una `Wallet`. Esto permite que cada cartera (personal o compartida) tenga su propio conjunto de categorías personalizables.
  - **`Transaction`:** El registro de movimiento. Cada transacción está ligada a una `Wallet`, una `Subcategory`, y un `User` (el autor).
- **Lógica de Registro Actualizada (`signup`):**
  - **Requisito:** Al registrarse, un usuario debe obtener automáticamente una cartera personal. Esta operación debe ser "todo o nada" para evitar datos inconsistentes.
  - **Implementación con Transacciones Anidadas de Prisma:** La solución se implementó usando una **escritura anidada (nested write)**. Dentro de una única operación `prisma.user.create`, se anidan las instrucciones para crear también la `WalletMembership` y la `Wallet` personal.
  - **Atomicidad y `ROLLBACK` (La "Pepita de Oro"):** Prisma convierte esta operación anidada en una **transacción de base de datos** real. Si alguna de las sub-operaciones falla, toda la transacción se revierte automáticamente (**`ROLLBACK`**). Esto garantiza la integridad de los datos sin necesidad de gestionar transacciones manualmente.
  - **Respuesta Enriquecida con `include`:** Se utiliza la opción `include` para que la respuesta de la creación devuelva no solo el `User`, sino también los datos relacionados de la `WalletMembership` y la `Wallet` que se crearon en la misma transacción.

### Paso 6: CRUD para el Módulo de Categorías

- **Objetivo:** Construir los endpoints para que un usuario autenticado pueda Crear, Leer, Actualizar y Borrar (CRUD) las categorías dentro de una de sus carteras (`Wallets`).

- **Implementación:**
  - **Estructura del Módulo:** Se generó la estructura estándar de NestJS con `CategoryModule`, `CategoryController` y `CategoryService`.
  - **DTOs (Contratos de Datos):**
    - `CreateCategoryDto`: Define los campos necesarios (`name`, `walletId`) para crear una categoría, con validadores de `class-validator` como `@IsUUID`.
    - `UpdateCategoryDto`: Utiliza `PartialType` de `@nestjs/mapped-types` para crear un DTO donde todos los campos son opcionales, ideal para operaciones de actualización parcial (`PATCH`).
  - **Protección de Rutas:** El `CategoryController` completo está protegido a nivel de clase con `@UseGuards(AuthGuard('jwt'))`, garantizando que ningún usuario no autenticado pueda acceder.
  - **Lógica de Autorización (El Cerebro en el Servicio):**
    - El `CategoryService` es responsable no solo de la lógica de negocio (interactuar con Prisma), sino también de la **autorización** (¿tiene este usuario permiso para hacer esto?).
    - Se creó una función auxiliar privada `checkWalletMembership(userId, walletId, ownerRequired)`. Este método reutilizable es el núcleo de la seguridad del módulo:
      1.  Verifica que el usuario (`userId` del token) es miembro de la cartera (`walletId`).
      2.  Opcionalmente, verifica si el rol de membresía es `OWNER` para acciones destructivas como actualizar o eliminar.
    - Esto asegura que un usuario no pueda ver, crear o modificar categorías en carteras a las que no pertenece.
  - **Pipes de Validación de Parámetros:** En el controlador, se utiliza `ParseUUIDPipe` en los parámetros de ruta (`@Param`) y de query (`@Query`) para validar que los IDs tengan el formato correcto antes de que lleguen al servicio, previniendo errores de base de datos y mejorando la seguridad.

### Paso 7: CRUD para el Módulo de Subcategorías

- **Objetivo:** Construir los endpoints para gestionar las `Subcategories`, que están anidadas dentro de una `Category`. Este módulo sirve para reforzar los patrones de diseño establecidos en el CRUD de Categorías.
- **Implementación:**
  - **Estructura y DTOs:** Se sigue la misma estructura que el `CategoryModule` (Controller, Service, DTOs con `PartialType` para updates).
  - **Lógica de Autorización Anidada:** La decisión de arquitectura clave aquí es cómo se manejan los permisos. Para realizar cualquier operación sobre una `Subcategory`, el servicio primero debe:
    1.  Consultar la `Subcategory` para encontrar el `id` de su `Category` padre.
    2.  Consultar la `Category` padre para encontrar el `id` de su `Wallet`.
    3.  Ejecutar la lógica de `checkWalletMembership` con el `userId` del token y el `walletId` obtenido.
  - **Lección Aprendida:** Este flujo demuestra cómo la autorización puede propagarse a través de relaciones en el modelo de datos, asegurando que los permisos a nivel de "contenedor" (la `Wallet`) protejan todos los recursos que contiene. Se identifica la duplicación de la función `checkWalletMembership`, marcándola como candidata a ser extraída a un `PermissionsService` compartido en una futura refactorización para seguir el principio DRY (Don't Repeat Yourself).

### Paso 8: CRUD para el Módulo de Transacciones

- **Objetivo:** Implementar la funcionalidad principal de la aplicación: la creación y gestión de transacciones de ingresos y gastos.
- **Implementación:**
  - **Estructura del Módulo:** Se creó la estructura estándar de NestJS (`TransactionModule`, `Controller`, `Service`, `DTOs`).
  - **DTOs Detallados:** El `CreateTransactionDto` utiliza una variedad de validadores de `class-validator` (`@IsNumber`, `@IsPositive`, `@IsEnum`, `@IsDateString`) para garantizar la integridad de los datos de la transacción antes de que lleguen a la lógica de negocio.
  - **Lógica de Autorización Multi-Nivel:** Este servicio presenta el caso de autorización más complejo hasta ahora:
    1.  **Permiso de Cartera:** Al igual que en otros módulos, se verifica la membresía del usuario en la `Wallet` (`checkWalletMembership`).
    2.  **Permiso de Pertenencia Cruzada:** Se añade una validación crucial para la operación de `create` y `update`: el servicio comprueba que la `Subcategory` proporcionada pertenezca realmente a la `Wallet` especificada. Esto previene que un usuario pueda asignar una transacción en su cartera a una categoría de otra cartera a la que no tiene acceso, manteniendo la integridad referencial.
    3.  **Permiso de Rol:** Las operaciones de escritura (`update`, `delete`) están restringidas a usuarios con el rol `OWNER` en la cartera.
  - **Manejo de Tipos de Datos:** El servicio se encarga de transformar los datos del DTO al formato requerido por la base de datos, como convertir una `date` en formato string a un objeto `Date` de JavaScript.

### Paso 9: Endpoints del Dashboard y Datos Agregados

- **Objetivo:** Crear endpoints especializados que no devuelvan datos crudos, sino información procesada y agregada, lista para ser consumida por componentes de visualización de datos (gráficos, resúmenes) en el frontend.

#### **9.1 - Resúmenes de Cartera (`/dashboard/summary`)**

- **Requisito:** Obtener una vista rápida del estado financiero de una cartera (ingresos totales, gastos totales, balance).
- **Implementación (Prisma `aggregate`):**
  - Se implementó el método `getWalletSummary` en el `DashboardService`.
  - En lugar de traer todas las transacciones y sumarlas en JavaScript, se utiliza la función `aggregate` de Prisma. Esta delega el cálculo de la suma (`_sum`) directamente a la base de datos PostgreSQL, lo cual es significativamente más eficiente y rápido.
  - Se ejecutan dos agregaciones en paralelo (una para `INCOME`, otra para `EXPENSE`) usando `Promise.all` para optimizar el tiempo de respuesta.

#### **9.2 - Gastos por Categoría (`/dashboard/expenses-by-category`)**

- **Requisito:** Obtener los gastos totales agrupados por categoría principal para alimentar un gráfico de pastel.
- **Implementación (Prisma `groupBy` y Enriquecimiento de Datos):**
  - El servicio primero utiliza `groupBy` de Prisma para agrupar las transacciones de gastos por `subcategoryId` y sumar sus montos.
  - Como `groupBy` devuelve solo los IDs, el resultado se "enriquece" en un segundo paso: se itera sobre los grupos, se busca la información completa de cada subcategoría (incluyendo su categoría padre) y se crea un nuevo array con los nombres de las categorías.
  - Finalmente, se utiliza el método `reduce` de JavaScript para sumar los montos de diferentes subcategorías que pertenecen a la misma categoría principal (ej. sumar "Supermercado" y "Restaurante" bajo "Comida").
  - El resultado se formatea como `{ name, value }`, un formato ideal para la mayoría de las librerías de gráficos.

#### **9.3 - Filtrado Avanzado de Transacciones**

- **Requisito:** Permitir al usuario buscar y filtrar su lista de transacciones por múltiples criterios como rango de fechas o tipo.
- **Implementación:**

  - **DTO para Query Params:** Se creó un `GetTransactionsFilterDto` para validar los parámetros opcionales de la URL.
  - **Construcción Dinámica de Consultas:** El `TransactionService` fue refactorizado para construir la cláusula `where` de Prisma de forma dinámica, añadiendo condiciones solo si los filtros correspondientes son proporcionados.

  - **Mejora en el Backend:** Se extendió el endpoint `GET /transactions` para aceptar también `categoryId` y `subcategoryId` como parámetros de filtro opcionales. El `TransactionService` ahora puede filtrar transacciones por una categoría específica (incluyendo todas sus subcategorías) o por una subcategoría individual.

  #### **9.4 - (Implementado) Filtrado Avanzado de Transacciones en `TransactionModule`**

- Como parte de la base para el dashboard, se mejoró el endpoint `GET /transactions` para aceptar filtros por `startDate`, `endDate` y `type`, permitiendo al frontend solicitar los datos precisos que necesita.

---

### **Apéndice: Desafíos Enfrentados y Lecciones Aprendidas**

#### **Resolución de un Problema Persistente de "Cannot Find Module"**

Durante la creación del decorador `@CurrentUser`, nos encontramos con un error persistente `TS2307: Cannot find module` que no se solucionaba con los métodos de depuración habituales (limpieza de caché de npm, reinicio de VS Code).

- **Diagnóstico:** Se determinó que la causa raíz era una **caché corrupta del servidor de TypeScript de VS Code en el entorno WSL**. El editor no estaba reconociendo un archivo que existía físicamente en el sistema de archivos.

- **Solución en Múltiples Pasos (Proceso de "Exorcismo"):** La solución requirió un proceso de invalidación de caché a varios niveles para forzar una re-indexación completa del proyecto:

  1.  **Recreación de Archivos:** La acción más efectiva fue eliminar por completo la carpeta y el archivo del decorador y recrearlos desde cero (incluso con un nombre ligeramente diferente, ej. `decorators`). Esto obligó al sistema de archivos a generar nuevas referencias.
  2.  **Limpieza Profunda de Dependencias:** Se realizó un ciclo completo de `rm -rf node_modules`, `rm package-lock.json`, `npm cache clean`, y `npm install` para descartar cualquier corrupción en las dependencias.
  3.  **Reinicio del Entorno Completo:** Se ejecutó `wsl --shutdown` desde PowerShell para detener y reiniciar el subsistema de WSL, seguido de un reinicio de Docker Desktop.
  4.  **Ajuste Final de ESLint:** Una vez solucionado el problema de resolución, aparecieron errores de linting (`no-unsafe-assignment`, etc.) debido a reglas muy estrictas. Estos se solucionaron desactivando dichas reglas en el archivo `eslint.config.mjs`, una práctica común para adaptar el linter a la naturaleza dinámica de los decoradores de NestJS.

- **Lección Aprendida:** En entornos complejos como WSL, los problemas de caché pueden ser profundos. Cuando el código y la estructura son correctos pero los errores persisten, un "reseteo" completo del entorno, incluyendo la recreación de los archivos problemáticos, es una estrategia de depuración válida y poderosa.

---

### **Parte 2: El Frontend (Angular)**

---

### Paso 10: Inicialización y Configuración del Proyecto Angular

- **Objetivo:** Crear la base para la aplicación de frontend utilizando el Angular CLI, configurada con las mejores prácticas modernas para una aplicación de panel de control (dashboard).

- **Decisiones de Arquitectura y Configuración:**
  - **Monorepo:** El proyecto de Angular se crea en una nueva carpeta `frontend/` en la raíz del repositorio, conviviendo con la carpeta `backend/`. Esto facilita la gestión del código y el control de versiones de toda la aplicación.
  - **Angular CLI:** Se utiliza el comando `ng new` para generar la estructura del proyecto.
  - **Componentes Standalone (`--standalone`):** Se optó por la arquitectura moderna de Angular, que simplifica la estructura de la aplicación al eliminar la necesidad de `NgModule`s. Los componentes, directivas y pipes ahora gestionan sus propias dependencias, lo que reduce el código repetitivo (`boilerplate`) y mejora la optimización (`tree-shaking`).
  - **SCSS (`--style=scss`):** Se eligió SCSS como preprocesador de CSS para aprovechar características avanzadas como variables, mixins y anidación, lo que permite un código de estilos más mantenible y escalable.
  - **Renderizado del Lado del Cliente (CSR):** Se optó por una configuración de SPA (Single Page Application) tradicional. Dado que la aplicación es una herramienta privada detrás de un login, el SEO no es una prioridad, y el CSR ofrece la experiencia de usuario más fluida e interactiva una vez que la aplicación ha cargado.
  - **Pivote a 100% Angular Material:**
    - **Decisión:** Tras encontrar dificultades de configuración con Tailwind CSS en el entorno WSL, se tomó la decisión arquitectónica de pivotar a una estrategia de UI basada exclusivamente en **Angular Material**.
    - **Justificación:** Este enfoque elimina la complejidad de la configuración, garantiza una alta consistencia visual y funcional, y aprovecha el ecosistema nativo de Angular, permitiendo un desarrollo más rápido y enfocado en la lógica de negocio. La personalización del diseño se logrará a través de SCSS, modificando el tema de Material.
  - **Gestión de Módulos de Material (Patrón "Barrel"):**
    - Para evitar la importación repetitiva de módulos de Material en cada componente standalone, se ha implementado un patrón de "barrel".
    - Se creó un archivo `shared/material/material.module.ts` que no es un `NgModule`, sino un simple archivo que exporta un array constante (`MATERIAL_MODULES`) con todos los módulos de UI necesarios.
    - Los componentes que necesiten Material pueden ahora importar este array y usar el operador "spread" (`...MATERIAL_MODULES`) en su propiedad `imports`, manteniendo el código limpio, centralizado y fácil de mantener.

### Paso 11: Estructura de Rutas y Páginas de Autenticación

- **Objetivo:** Construir la arquitectura de enrutamiento para la sección de autenticación y desarrollar la estructura visual inicial de la página de Login.

- **Implementación y Decisiones Clave:**
  - **Organización de Módulos por Funcionalidad:** Se creó una carpeta `src/app/auth/` para contener todos los artefactos relacionados con la autenticación (componentes, rutas, servicios). Dentro de ella, se utiliza una subcarpeta `pages/` para diferenciar los componentes que actúan como vistas completas.
  - **Enrutamiento por Módulo (`Feature Routing`):**
    - Se creó un archivo `auth.routes.ts` que define las rutas específicas de esta funcionalidad (`login`, `register`).
    - En el archivo principal `app.routes.ts`, se utiliza **lazy loading** (`loadChildren`) para cargar estas rutas. Esta es una práctica de rendimiento crucial: el código de las páginas de autenticación solo se descarga del servidor cuando el usuario navega a `/auth`, haciendo que la carga inicial de la aplicación sea más rápida.
  - **UI del Login:**
    - Se maquetó la estructura visual de la página de Login utilizando componentes de **Angular Material** como `mat-card` y `mat-form-field`. Esto proporciona una base de UI accesible y funcional desde el principio.
    - Se aplicaron estilos básicos con **SCSS** para centrar el formulario y asegurar una presentación limpia, siguiendo el enfoque "funcionalidad primero, diseño detallado después".

### Paso 12: Conexión del Formulario de Login a la API

- **Objetivo:** Darle funcionalidad al formulario de Login, permitiendo a los usuarios autenticarse contra el backend y persistir el estado de la sesión en el navegador.

- **Implementación y Decisiones Clave:**
  - **Formularios Reactivos (`ReactiveFormsModule`):** Se eligió el enfoque de Formularios Reactivos de Angular por su robustez y facilidad para las pruebas.
    - Se creó un `FormGroup` en el `LoginComponent` utilizando `FormBuilder`.
    - Se definieron `Validators` (`required`, `email`, etc.) directamente en el componente, creando una primera capa de validación en el cliente que mejora la experiencia de usuario al dar feedback inmediato.
    - El estado del formulario se usa para deshabilitar dinámicamente el botón de envío (`[disabled]="loginForm.invalid"`), previniendo peticiones inválidas.
  - **Servicio de Abstracción de API (`AuthService`):**
    - Se creó un `AuthService` en Angular para encapsular toda la lógica de comunicación con los endpoints de autenticación.
    - Utiliza el `HttpClient` de Angular (inyectado a través de `provideHttpClient` en `app.config.ts`) para realizar las peticiones `POST`.
    - Devuelve `Observables`, siguiendo el patrón estándar de programación reactiva de Angular.
  - **Manejo del Token (JWT):**
    - El `LoginComponent` se suscribe al `Observable` del `AuthService`.
    - En caso de una respuesta exitosa, el `access_token` recibido de la API se almacena en el **`localStorage`** del navegador.
    - **Justificación de `localStorage`:** A diferencia de la base de datos (que vive en el servidor), `localStorage` es un almacenamiento persistente en el navegador del cliente. Es el lugar estándar para guardar el token JWT, permitiendo que la aplicación recuerde que el usuario está autenticado incluso si refresca la página o cierra y vuelve a abrir el navegador.

### Paso 13: Mecanismos de Sesión y Protección de Rutas (Interceptor y Guard)

- **Objetivo:** Automatizar el uso del token JWT guardado y proteger las áreas privadas de la aplicación, asegurando que solo los usuarios autenticados puedan acceder a ellas.

#### **13.1 - Interceptor HTTP para Autenticación**

- **Concepto:** Un `HttpInterceptor` en Angular es una función que se sitúa en medio de todas las peticiones HTTP salientes para modificarlas.
- **Implementación (`auth.interceptor.ts`):** Se creó un interceptor funcional que busca el `access_token` en `localStorage`. Si existe, clona la petición y le añade la cabecera `Authorization: Bearer <token>`. Se registra globalmente en `app.config.ts` para automatizar la autenticación de todas las llamadas a la API.

#### **13.2 - Route Guard para Autorización de Vistas**

- **Concepto:** Un `Guard` en el enrutador de Angular es una función que se ejecuta antes de permitir la navegación a una ruta, devolviendo `true` (permitir) o `false` (bloquear).
- **Implementación (`auth.guard.ts`):** Se creó un `CanActivateFn` que comprueba la existencia del `access_token` en `localStorage`. Si el token no existe, cancela la navegación y redirige al usuario a la página de `/auth/login`.
- **Aplicación:** El guardián se aplica a las rutas principales que necesitan protección en `app.routes.ts` utilizando la propiedad `canActivate: [authGuard]`.

#### **13.3 - Desafíos Enfrentados y Soluciones**

- **Problema de Redirección:** Se detectó un bug donde la redirección al dashboard fallaba porque el `AuthGuard` buscaba el token con una clave incorrecta en `localStorage` (`'token'` en lugar de `'access_token'`).
- **Solución:** Se estandarizó el uso de la clave `'access_token'` en toda la aplicación (tanto en el `AuthService` que lo guarda como en el `AuthGuard` que lo lee), solucionando el flujo de redirección.

### Paso 14: Construcción de la Página Principal del Dashboard

- **Objetivo:** Crear la primera vista funcional para el usuario autenticado, mostrando un resumen de su cartera y una visualización gráfica de sus gastos.

- **Implementación y Decisiones Clave:**

  - **Servicio de Datos del Dashboard:** Se creó un `DashboardService` en Angular, dedicado a comunicarse con los endpoints `/dashboard/*` del backend. Este servicio encapsula las llamadas HTTP para obtener datos agregados, como el resumen de la cartera y los gastos por categoría.
  - **Componente Contenedor (`HomeComponent`):** Este componente actúa como el "cerebro" de la página. En su `ngOnInit`, orquesta las llamadas al `DashboardService` para obtener los datos necesarios.
  - **Visualización de Datos:**
    - Los datos de resumen (ingresos, gastos, balance) se muestran en tarjetas (`mat-card`) para una lectura rápida.
    - Se utiliza el **`currency` pipe** de Angular para formatear los valores numéricos como moneda local, mejorando la presentación y la experiencia de usuario.
  - **Integración de Gráficos con `ngx-charts`:**

    - Se eligió `ngx-charts` como librería de visualización por su buena integración con Angular y su facilidad de uso.
    - Se implementó un gráfico de dona (`ngx-charts-pie-chart`) en la plantilla del `HomeComponent`.
    - La propiedad `[results]` del componente del gráfico se enlaza directamente al array de datos `expensesByCategory` que viene de la API, demostrando un flujo de datos reactivo y eficiente desde el backend hasta la UI.

    #### **14.1 - Depuración y Tipado Fuerte en Plantillas**

- **Desafío:** Durante la implementación del gráfico, surgieron errores de TypeScript en la plantilla HTML, como `Type '"below"' is not assignable to type 'LegendPosition'`.
- **Solución y Buena Práctica:** Se resolvió importando el `enum` `LegendPosition` de `@swimlane/ngx-charts` directamente en el archivo TypeScript del componente (`home.component.ts`) y creando una propiedad de clase para almacenar el valor deseado (ej. `legendPosition: LegendPosition = LegendPosition.Below;`).
- **Lección Aprendida:** Cuando se utiliza el _binding de propiedad_ (`[prop]="value"`), Angular evalúa `value` como una expresión de TypeScript. Para tipos complejos como los `enums`, la mejor práctica es manejar el valor en el TypeScript del componente y enlazar la propiedad de la plantilla a esa variable de componente. Esto aprovecha al máximo la seguridad de tipos, permite el autocompletado en el editor y mantiene la plantilla más limpia.

### Paso 15: Implementación del Layout Principal de la Aplicación

- **Objetivo:** Crear una estructura de navegación persistente (shell) para todas las vistas autenticadas, utilizando un menú lateral (sidenav) y una barra de herramientas superior (toolbar).

- **Implementación y Decisiones Clave:**
  - **Componente de Layout (`DashboardLayoutComponent`):** Se creó un componente dedicado para actuar como el "esqueleto" de la aplicación. Este componente no contiene lógica de negocio, solo la estructura visual.
  - **Uso de Componentes de `Angular Material`:**
    - `MatSidenavContainer`, `MatSidenav` y `MatSidenavContent`: Se utilizaron para crear un layout robusto de navegación lateral. El `mode="side"` asegura que el contenido principal se ajuste cuando el menú se muestra u oculta.
    - `MatToolbar`: Proporciona una barra de herramientas superior estándar. Incluye un botón que interactúa con el `MatSidenav` (`sidenav.toggle()`) para controlar su visibilidad.
    - `MatNavList` y `mat-list-item`: Se usan para crear una lista de navegación semánticamente correcta dentro del sidenav.
  - **Arquitectura de Enrutamiento Padre-Hijo:**
    - La configuración de rutas del dashboard (`dashboard.routes.ts`) se refactorizó para adoptar un patrón de anidamiento.
    - La ruta padre (`path: ''`) ahora renderiza el `DashboardLayoutComponent`.
    - Las páginas reales (como `HomeComponent`) se definen como rutas `children`. Estas se renderizan dentro del `<router-outlet>` del `DashboardLayoutComponent`.
    - **Beneficio:** Esta arquitectura asegura que el layout (header, sidenav) se renderice una sola vez y persista a través de la navegación entre las diferentes secciones del dashboard, creando una experiencia de usuario fluida y de aplicación de una sola página (SPA).
  - **Enlaces de Ruta Activos (`routerLinkActive`):** Se utiliza la directiva `routerLinkActive` en los enlaces del menú. Angular añade automáticamente una clase CSS (`active-link`) al enlace correspondiente a la ruta activa, permitiéndonos resaltar visualmente la sección actual en la que se encuentra el usuario.

### Paso 16: Implementación de la Vista de Lista de Transacciones

- **Objetivo:** Crear una vista detallada y funcional donde el usuario pueda ver todas sus transacciones, sentando las bases para la interacción principal con la aplicación.

- **Implementación y Decisiones Clave:**
  - **Componente Dedicado (`TransactionListComponent`):** Se generó un nuevo componente de página dentro del `DashboardModule` para encapsular toda la lógica y la vista de la lista de transacciones.
  - **Servicio de Datos (`TransactionService` Angular):** Se creó un servicio en una carpeta de dominio `transactions/` para manejar la comunicación con la API de transacciones del backend. Esto separa la lógica de obtención de datos de la lógica de presentación, siguiendo el principio de responsabilidad única.
  - **Indicador de Carga (Spinner Reutilizable):**
    - Se creó un `LoadingSpinnerComponent` genérico en la carpeta `shared/components`.
    - En la `TransactionListComponent`, se implementó una propiedad `isLoading` que se activa antes de la llamada a la API y se desactiva en el bloque `finalize` del observable de RxJS. Esto asegura que el spinner se oculte tanto si la petición tiene éxito como si falla.
    - La plantilla utiliza `*ngIf` para mostrar condicionalmente el spinner o la lista de resultados, mejorando la experiencia de usuario (UX) durante la carga de datos.
  - **Diseño de la Lista (Tarjeta de Transacción):**
    - **Decisión Arquitectónica:** En lugar de usar `mat-table`, que es difícil de hacer responsive, se optó por un enfoque "Mobile-First" utilizando `div`s con `display: flex`. Se abandonó el uso de `mat-list` para tener un control total y explícito sobre el layout.
    - **Maquetación:** Cada transacción se representa como una tarjeta individual con un layout horizontal claro: [Icono] [Descripción/Detalles] [Monto].
    - **Estilos Dinámicos:** Se utiliza la directiva `[ngClass]` para aplicar clases CSS condicionales, cambiando el color del icono y del monto dependiendo de si la transacción es un `INCOME` (verde) o un `EXPENSE` (rojo).
    - **Pipes de Angular:** Se usan los pipes `date` y `currency` para formatear los datos directamente en la plantilla, manteniendo la lógica de presentación fuera del componente TypeScript.
  - **Botón Flotante de Acción (FAB):** Se añadió un `mat-fab` para la acción principal de la página (añadir una nueva transacción), siguiendo las guías de diseño de Material para acciones primarias en una vista.

### Paso 17: Implementación de la Vista de Lista de Transacciones y Filtros Avanzados

- **Objetivo:** Construir la vista principal para la gestión de transacciones, mostrando una lista de movimientos y proporcionando una interfaz de usuario robusta para filtrarlos dinámicamente.

- **Implementación y Decisiones Clave:**
  - **Componente y Servicio Dedicados:** Se siguió el patrón establecido, creando un `TransactionListComponent` para la vista y un `TransactionService` en Angular para encapsular la lógica de API, manteniendo una clara separación de responsabilidades.
  - **Carga Inicial de Datos:** En el `ngOnInit`, se realiza una llamada inicial a `loadTransactions()` para poblar la vista con todos los datos disponibles tan pronto como el componente se carga, proporcionando valor inmediato al usuario.
  - **Formulario de Filtros Reactivo (`filterForm`):**
    - Se implementó un `FormGroup` para gestionar el estado de todos los controles de filtro (`type`, `startDate`, `endDate`, `categoryId`, `subcategoryId`).
    - Este enfoque centraliza el estado de los filtros y facilita la interacción con ellos de forma reactiva.
  - **Lógica de Filtros Dinámicos y Dependientes (RxJS):**
    - **Filtros Independientes:** La recarga de transacciones se dispara escuchando el `valueChanges` del `filterForm` completo. Para optimizar el rendimiento y la UX, se utilizan operadores de RxJS:
      - `debounceTime(400)`: Evita hacer llamadas a la API con cada pulsación de tecla o cambio rápido, esperando a que el usuario haga una pausa.
      - `distinctUntilChanged()`: Previene llamadas duplicadas si el valor de los filtros no ha cambiado realmente.
    - **Filtros Dependientes (Categoría -> Subcategoría):** Se implementó una lógica reactiva separada para los filtros anidados.
      - Se suscribe a los `valueChanges` del control de `categoryId`.
      - Utiliza el operador `switchMap` para cancelar peticiones anteriores y lanzar una nueva llamada al `SubcategoryService` cada vez que se selecciona una nueva categoría.
      - Esto asegura que el desplegable de subcategorías siempre muestre opciones relevantes y se actualice de forma eficiente.
  - **Manejo de Fechas (Localización vs. API):**
    - **UI:** Se configuró la localización de Angular (`LOCALE_ID`) y Angular Material (`MAT_DATE_LOCALE`) a `'es-CL'`. Esto hace que el `mat-date-range-input` muestre y acepte fechas en el formato `DD/MM/YYYY`, familiar para el usuario.
    - **Lógica de Envío:** En el componente, antes de enviar los filtros a la API, la función `formatDate` de Angular se utiliza para convertir las fechas al formato estándar ISO (`YYYY-MM-DD`), que es el que el backend espera. Esta transformación garantiza una comunicación robusta y sin ambigüedades con el servidor.

### Paso 18: Creación de Transacciones desde el Frontend

- **Objetivo:** Permitir al usuario añadir nuevas transacciones a través de una interfaz de usuario intuitiva y fluida, completando el ciclo CRUD principal de la aplicación.

- **Implementación y Decisiones Clave:**
  - **Experiencia de Usuario con Diálogo Modal (`MatDialog`):**
    - **Decisión:** En lugar de navegar a una nueva página, la creación de transacciones se maneja a través de un **diálogo modal**.
    - **Justificación:** Esta elección proporciona una UX superior, ya que el usuario no pierde el contexto de la lista de transacciones que está viendo. La acción de "añadir" se siente como una tarea rápida y superpuesta.
  - **Componente de Formulario Reutilizable (`TransactionFormComponent`):**
    - Se creó un componente dedicado exclusivamente para el formulario. Esto sigue el principio de responsabilidad única y permite que el mismo formulario pueda ser reutilizado en el futuro para una funcionalidad de "editar transacción".
  - **Paso de Datos a Diálogos (`MAT_DIALOG_DATA`):** Se utiliza el token de inyección `MAT_DIALOG_DATA` para pasar información esencial (como el `walletId` actual) desde el componente padre (`TransactionListComponent`) al componente hijo dentro del diálogo (`TransactionFormComponent`).
  - **Comunicación de Vuelta y Refresco de Datos:**
    - El `TransactionFormComponent` utiliza `MatDialogRef` para controlar su propio estado. Al guardar una transacción con éxito, llama a `dialogRef.close(true)`.
    - El `TransactionListComponent` se suscribe al evento `afterClosed()` del diálogo. Si recibe el valor `true`, interpreta que la operación fue exitosa y vuelve a llamar a su método `loadTransactions()`.
    - Este patrón de **"abrir -> actuar -> cerrar con resultado -> reaccionar"** es el estándar para manejar la comunicación y el refresco de datos con diálogos en Angular.

### Paso 19: Edición de Transacciones y Reutilización de Componentes

- **Objetivo:** Implementar la funcionalidad para que los usuarios puedan editar una transacción existente, reutilizando el formulario de creación para seguir el principio DRY (Don't Repeat Yourself).

- **Implementación y Decisiones Clave:**
  - **Componente de Formulario "Inteligente" (`TransactionFormComponent`):**
    - Se refactorizó el componente para que pudiera operar en dos modos: "Crear" y "Editar".
    - Se añadió una propiedad `isEditMode` (booleano) que se determina en el `constructor` al verificar si se han recibido datos de una transacción a través del `MAT_DIALOG_DATA`.
    - **En modo "Editar" (`ngOnInit`):** El componente utiliza `form.patchValue()` para rellenar los campos del formulario con los datos de la transacción existente. Se implementó lógica adicional para manejar los `selects` dependientes (categoría -> subcategoría), asegurando que se carguen las opciones correctas y se preseleccione el valor adecuado.
  - **Lógica de Guardado Condicional:** El método `onSave()` ahora contiene una bifurcación `if (this.isEditMode)`. Dependiendo del modo, llama al método `updateTransaction()` o `createTransaction()` del servicio de Angular, enviando una petición `PATCH` o `POST` respectivamente.
  - **Reutilización y Eficiencia:** Este patrón de crear un componente de formulario único para las operaciones de Crear y Editar es una práctica estándar muy potente. Reduce drásticamente la duplicación de código (HTML, SCSS y TypeScript), facilita el mantenimiento y asegura una experiencia de usuario consistente.
  - **Flujo de Datos:** El `TransactionListComponent` es responsable de abrir el diálogo. Para editar, pasa el objeto de la transacción completa al `data` del diálogo. Para crear, solo pasa el `walletId`.

### Paso 20: Refactorización a Tipado Fuerte (Eliminación de `any`)

- **Objetivo:** Mejorar la calidad y robustez del código del frontend eliminando el uso del tipo `any` y reemplazándolo con interfaces explícitas, siguiendo las mejores prácticas de TypeScript.
- **Implementación y Decisión de Arquitectura:**
  - **Justificación:** El uso de `any` desactiva las comprobaciones de tipo de TypeScript, lo que puede llevar a errores en tiempo de ejecución y reduce la eficacia de herramientas como el autocompletado. Refactorizar a un tipado fuerte es un paso crucial para asegurar la mantenibilidad a largo plazo de la aplicación.
  - **Interfaz `Transaction`:** Se definió una interfaz `Transaction` detallada en un archivo `transaction.types.ts`. Esta interfaz modela con precisión la estructura de los datos devueltos por la API del backend, incluyendo las relaciones anidadas (`subcategory`, `category`).
  - **Aplicación a Través de las Capas:**
    - **Servicio (`TransactionService`):** Se actualizaron las firmas de todos los métodos para que los `Observables` devuelvan los tipos correctos (ej. `Observable<Transaction[]>` en lugar de `Observable<any[]>`).
    - **Componente (`TransactionListComponent`):** La propiedad que almacena la lista de transacciones se tipó como `Transaction[]`.
  - **Beneficios Obtenidos:**
    - **Seguridad Estática:** El compilador de TypeScript ahora puede detectar errores de tipeo (ej. acceder a una propiedad inexistente) durante el desarrollo, antes de que el código llegue al navegador.
    - **Mejora de la Experiencia de Desarrollo (DX):** El editor de código ahora proporciona autocompletado (IntelliSense) preciso para los objetos de transacción, tanto en los archivos TypeScript como en las plantillas HTML, acelerando el desarrollo y reduciendo errores.

### Paso 21: Eliminación de Transacciones con Diálogo de Confirmación

- **Objetivo:** Completar el ciclo CRUD permitiendo a los usuarios eliminar transacciones de forma segura.
- **Implementación y Decisión de UX:**
  - **Prevención de Errores de Usuario:** Para evitar eliminaciones accidentales, una acción destructiva por naturaleza, no se elimina la transacción directamente. En su lugar, se implementó un **diálogo de confirmación** modal.
  - **Componente de Confirmación Reutilizable (`ConfirmDialogComponent`):**
    - Se creó un componente genérico y reutilizable para las confirmaciones. Recibe un `title` y un `message` a través de `MAT_DIALOG_DATA`, lo que permite usarlo para confirmar cualquier acción en el futuro (ej. "¿Eliminar categoría?", "¿Salir sin guardar?").
    - Los botones del diálogo devuelven un valor booleano a través de `mat-dialog-close`, comunicando la decisión del usuario de vuelta al componente que lo abrió.
  - **Flujo de Eliminación Reactivo:**
    - El `TransactionListComponent` abre el `ConfirmDialogComponent`.
    - Se suscribe al `afterClosed()` del diálogo.
    - Utiliza el operador `filter(result => result === true)` de RxJS para ejecutar la lógica de eliminación **solo si** el usuario confirmó la acción.
    - Tras una llamada exitosa al `deleteTransaction` del servicio, se vuelve a llamar a `loadTransactions()` para refrescar la UI, manteniendo la consistencia de los datos mostrados.

### Paso 22: Gestión de Estado Central con un `WalletContextService`

- **Objetivo:** Eliminar los `walletId` hardcodeados y crear un sistema centralizado y reactivo para gestionar la cartera activa del usuario.

- **Decisión de Arquitectura: Servicio de Estado con `BehaviorSubject`:**
  - En lugar de usar una librería de gestión de estado compleja (como NgRx o Redux), se optó por un enfoque más simple y nativo de Angular/RxJS para este caso de uso.
  - Se creó un `WalletContextService` que actúa como la **única fuente de verdad** para la cartera activa.
- **Implementación:**
  - **`BehaviorSubject` (`activeWallet$`):** El servicio utiliza un `BehaviorSubject` de RxJS para almacenar y emitir la cartera activa. `BehaviorSubject` es ideal porque guarda el último valor emitido y se lo entrega inmediatamente a cualquier nuevo suscriptor.
  - **Flujo de Inicialización:**
    1.  Después de un login exitoso, el `LoginComponent` llama a `walletContext.loadUserWallets()`.
    2.  Este método utiliza un `UserService` para llamar a `GET /users/me` y obtener todas las carteras del usuario.
    3.  La primera cartera de la lista se establece como la activa por defecto emitiendo un valor a través del `BehaviorSubject` (`.next()`).
  - **Consumo Reactivo en Componentes:**
    - Componentes como `HomeComponent` y `TransactionListComponent` fueron refactorizados para **suscribirse** al `activeWallet$` del servicio.
    - Cada vez que se emite una nueva cartera activa, la lógica dentro de la suscripción se dispara automáticamente, volviendo a cargar los datos (resúmenes, transacciones, etc.) correspondientes a la nueva cartera.
- **Beneficio:** Este patrón desacopla los componentes entre sí. Ningún componente necesita saber "quién" cambió la cartera; solo necesitan "reaccionar" al cambio emitido por el servicio central. Esto hace que la aplicación sea increíblemente escalable y fácil de mantener.

### Paso 23: Integración del `WalletContextService` en los Componentes

- **Objetivo:** Refactorizar los componentes de página (`HomeComponent`, `TransactionListComponent`) para que consuman el estado de la cartera activa desde el `WalletContextService`, eliminando los IDs hardcodeados y haciendo la aplicación completamente dinámica.

- **Implementación y Patrón Reactivo:**
  - **Suscripción al Estado Central:** En el `ngOnInit` de cada componente, se establece una suscripción al `Observable` `walletContext.activeWallet$`.
  - **Reacción a los Cambios:** Dentro de la suscripción, se implementó la lógica para que, en cuanto se reciba un objeto `Wallet` válido, se disparen los métodos de carga de datos correspondientes (ej. `loadDashboardData`, `loadTransactions`).
  - **Resultado:** Este patrón crea una aplicación reactiva. Cualquier cambio en la cartera activa (que haremos en el siguiente paso con un selector) se propagará automáticamente a todos los componentes suscritos, que se actualizarán sin necesidad de lógica de comunicación compleja entre ellos.
  - **Limpieza de Suscripciones (`ngOnDestroy`):** Se implementó el patrón `takeUntil(destroy$)` en todas las suscripciones de larga duración. En el `ngOnDestroy` del componente, se emite un valor en el `destroy$` Subject, lo que completa automáticamente todas las suscripciones activas. Esta es una práctica de nivel senior para prevenir fugas de memoria en aplicaciones SPA.

---

#### ** - Desafíos Enfrentados Durante la Conexión Frontend-Backend**

- **Problema 1: Error `NG01101 (Expected async validator)`:**

  - **Síntoma:** La aplicación fallaba al escribir en el campo de contraseña.
  - **Causa:** Una ambigüedad en la forma en que `FormBuilder` interpreta los arrays de validadores.
  - **Solución:** Se refactorizó la creación del `FormGroup` para usar `new FormControl()` explícitamente para cada campo. Esto elimina cualquier ambigüedad para el motor de formularios de Angular, especificando claramente que solo se están usando validadores síncronos.

- **Problema 2: Error de CORS (`HttpErrorResponse status: 0`):**

  - **Síntoma:** Las peticiones desde Angular fallaban con un error de "conexión rechazada" o "error desconocido".
  - **Causa:** La política de seguridad "Same-origin" del navegador, que impide que un origen (`http://localhost:4200`) haga peticiones a otro (`http://localhost:3000`) sin permiso explícito.
  - **Solución:** Se habilitó CORS en el backend de NestJS. En `main.ts`, se añadió `app.enableCors()`, especificando el `origin` exacto del frontend de Angular. Esto le indica al servidor que confíe y acepte las peticiones que vienen de nuestra aplicación cliente.

- **Problema 3: Error `404 Not Found` en el Login:**
  - **Síntoma:** Después de solucionar CORS, la petición de login recibía un error 404.
  - **Causa:** Una inconsistencia de nombres. El endpoint en el backend era `/auth/signin`, pero el `AuthService` de Angular estaba llamando a `/auth/login`.
  - **Solución:** Se alinearon los nombres, actualizando la ruta en el `AuthService` de Angular para que coincidiera con la ruta definida en el `AuthController` de NestJS.

---

### Paso 24: Selector de Wallet en el Toolbar

- **Objetivo:** Cerrar el hueco dejado en el Paso 23 — permitir al usuario **cambiar** la cartera activa desde la UI, en lugar de quedar fijo siempre en la primera cartera devuelta por `GET /users/me`.

- **Implementación:**
  - **`WalletContextService`:** se agregó un segundo `BehaviorSubject` (`userWalletsSubject`, expuesto como `userWallets$`) que publica la lista completa de carteras del usuario — antes se guardaba en una propiedad privada sin forma de leerla desde fuera del servicio. También se agregó `setActiveWallet(wallet)`, que simplemente hace `.next()` sobre el `activeWalletSubject` ya existente.
  - **`DashboardLayoutComponent`:** el shell (sidenav + toolbar) ahora inyecta `WalletContextService` y expone `activeWallet$`/`userWallets$` a la plantilla. En el `mat-toolbar` se agregó un botón con `matMenuTriggerFor` que muestra el nombre de la cartera activa; al hacer clic despliega un `mat-menu` con todas las carteras del usuario (usando `*ngFor` sobre `userWallets$ | async`), marcando con un ícono distinto la que está actualmente activa. Al seleccionar una cartera se llama a `onSelectWallet(wallet)`, que delega en `walletContext.setActiveWallet(wallet)`.
  - **Sin cambios de backend:** los endpoints de dashboard/transacciones ya aceptaban `walletId` como query param desde los pasos anteriores, así que no fue necesario tocar el backend.

- **Por qué no hizo falta tocar `HomeComponent` ni `TransactionListComponent`:** ambos ya estaban suscritos a `activeWallet$` desde el Paso 23 (con `takeUntil(destroy$)`). En cuanto `setActiveWallet()` emite un nuevo valor, esas suscripciones se disparan solas y recargan sus datos — el selector solo necesitó **producir** el evento, no propagarlo manualmente. Esto confirma en la práctica el beneficio de desacoplamiento descrito en el Paso 22.

### Paso 25: Logout Funcional

- **Objetivo:** El link "Cerrar Sesión" del sidenav existía visualmente desde el Paso 15 pero no tenía ningún handler — no había forma de cerrar sesión desde la UI.
- **Implementación:**
  - **`AuthService`:** se agregó `logout()`, que simplemente hace `localStorage.removeItem('access_token')`. Sigue el mismo principio de responsabilidad única que ya tenía `login()` (el servicio solo gestiona el token; no navega).
  - **`DashboardLayoutComponent`:** se inyectan `AuthService` y `Router`; el nuevo método `logout()` llama a `authService.logout()` y luego navega a `/auth/login` con `router.navigate(...)`.
  - **Plantilla:** el `<a mat-list-item>` de "Cerrar Sesión" ahora tiene `(click)="logout()"`.
- **Por qué es seguro:** `authGuard` ya verificaba la presencia del token en `localStorage` antes de permitir el acceso a `/dashboard/*`; al borrarlo, cualquier intento de volver a una ruta protegida (o de recargar la página) redirige automáticamente a `/auth/login` sin lógica adicional.

### Paso 26: Página de Registro

- **Objetivo:** `RegisterComponent` era un stub vacío desde el Paso 10 (solo `<p>register works!</p>`), aunque la ruta `/auth/register` y el link desde el login ya existían. No había forma de crear una cuenta desde la UI.
- **Implementación:**
  - **`AuthService`:** se agregó `signup(credentials)`, que hace `POST /auth/signup` y tipa la respuesta como `User` (misma interfaz que ya se usaba para `GET /users/me`, ya que el backend devuelve la forma `{ id, email, name, memberships, ... }` sin la contraseña). A diferencia de `login()`, no guarda nada en `localStorage`: el backend de signup no devuelve `access_token`, solo crea el usuario (+ wallet personal, ya resuelto en el backend desde el Paso 5).
  - **`RegisterComponent`:** replica el mismo patrón que `LoginComponent` (Reactive Forms con `FormBuilder`/`FormControl` explícitos, mismas clases Material). Formulario con `name`, `email`, `password` (mínimo 8 caracteres, igual que el `SignUpDto` del backend). Al enviar, llama a `authService.signup(...)` y, si sale bien, navega a `/auth/login` para que el usuario inicie sesión con la cuenta recién creada.
  - **Plantilla/estilos:** se reutilizó la plantilla y el SCSS de `LoginComponent` (mismas clases `.login-container`/`.login-card`/`.login-form`), cambiando el título/subtítulo y agregando el campo `name`; el link de acciones ahora apunta de vuelta a `/auth/login`.
- **Decisión de UX (no auto-login):** se optó por redirigir a login en vez de encadenar automáticamente un `signin` tras el registro exitoso, para no acoplar el flujo de registro al de autenticación — mantiene cada método del `AuthService` con una sola responsabilidad, igual que `logout()` en el Paso 25.
- **Feedback visual en la UI:** al probarlo se notó que un registro exitoso no daba ninguna señal visible antes de redirigir. Primer intento con `MatSnackBar` (descartado, ver Paso 27) por sentirse poco visible; se reemplazó por el `NotificationService` + `AlertDialogComponent` centralizados del Paso 27.

### Paso 27: Servicio Centralizado de Notificaciones (`NotificationService`)

- **Objetivo:** el feedback de éxito/error del registro (Paso 26) se había resuelto con `MatSnackBar`, pero era poco visible (una barra abajo, poca duración) y no escalaba: cada componente hubiera tenido que repetir la misma lógica para mostrar mensajes de éxito/error, y el login tampoco daba ninguna señal de "sesión iniciada" ni de "credenciales incorrectas".
- **Decisión de diseño — `MatDialog` en vez de una librería externa (SweetAlert2):** el proyecto ya había migrado deliberadamente de Tailwind a "100% Angular Material" en el Paso 10 para mantener consistencia visual. Traer SweetAlert2 habría roto esa consistencia y sumado una dependencia externa más. En cambio, se reutilizó exactamente el mismo patrón que ya existía para `ConfirmDialogComponent` (Paso 21): un diálogo genérico reutilizable, pero para notificaciones informativas en lugar de confirmaciones.
- **Implementación:**
  - **`AlertDialogComponent`** (`shared/components/alert-dialog/`): diálogo genérico con `type: 'success' | 'error'` recibido por `MAT_DIALOG_DATA`, junto a `title`/`message`. Muestra un ícono grande (`check_circle` verde o `cancel` rojo según el tipo) y un único botón "Aceptar" que cierra el diálogo.
  - **`NotificationService`** (`core/services/notification.service.ts`, `providedIn: 'root'`): expone `success(message, title?)` y `error(message, title?)`, ambos abren el `AlertDialogComponent` vía `MatDialog.open(...)` (mismo `width: '350px'` que usa `ConfirmDialogComponent`) y devuelven el `MatDialogRef`, para que el llamador pueda encadenar lógica en `afterClosed()` si lo necesita.
  - **Consumo en `RegisterComponent`:** reemplaza el `MatSnackBar` anterior. Al tener éxito, se suscribe a `afterClosed()` del diálogo de éxito y recién ahí navega a `/auth/login` — el usuario ve y confirma el mensaje antes de que la pantalla cambie. Si falla, `notification.error(message)` muestra el error del backend (ej. "Credentials taken").
  - **Consumo en `LoginComponent`:** análogo — éxito muestra "Sesión iniciada correctamente" y navega a `/dashboard` recién al cerrar el diálogo; error muestra el mensaje del backend (`Invalid credentials`) con el título "Credenciales incorrectas".
  - **Limpieza:** se retiró `MatSnackBarModule` de `MATERIAL_MODULES` al quedar sin uso en todo el proyecto tras este reemplazo.

### Paso 28: Rediseño Visual (Theming M3 + Consistencia)

- **Objetivo:** al revisar la app completa (login, dashboard, transacciones) se notó que no había una identidad visual coherente — cada pantalla se había construido paso a paso sin una pasada de diseño unificada. Colores hardcodeados y sin relación entre sí (rosa en el fondo del login, cyan en la imagen de stock, índigo en los links, azul marino en el sidenav, azure en el tema base de Material) hacían que la app se sintiera "apagada" y sin vida.
- **Decisión de diseño — theming M3 en vez de hardcodear hex, sin sumar librerías:** el proyecto ya usa la API de theming M3 de Angular Material (`mat.theme(...)` en `styles.scss`), pero casi ningún componente la aprovechaba — seguían usando colores hex sueltos de versiones anteriores del diseño. La solución fue doble: (1) elegir una paleta más cálida y con identidad (`primary: mat.$green-palette` — asociación con dinero/crecimiento, en vez del azure genérico; `tertiary: mat.$violet-palette` como acento secundario), y (2) reemplazar los colores hardcodeados de cada componente por las variables CSS que Angular Material expone automáticamente (`--mat-sys-primary`, `--mat-sys-primary-container`, `--mat-sys-inverse-surface`, `--mat-sys-surface-container-low`, etc.), para que toda la app quede atada a un único origen de verdad.
- **Implementación:**
  - **`styles.scss`:** paleta cambiada a verde/violeta; `body` usa `var(--mat-sys-surface-container-low)` como fondo base en vez de blanco puro.
  - **Login/Registro:** se sacó la imagen de stock (`dinerin.jpg`, cyan, no combinaba con nada) y el fondo rosa hardcodeado. Se reemplazaron por un `hero-banner` con gradiente `primary → tertiary` y un ícono (`savings`) + el nombre de la marca — más parecido a una app fintech real que a una ilustración genérica. El fondo de la página ahora es un gradiente sutil `primary-container → surface-container-low`. El link "¿No tienes cuenta?" usa `var(--mat-sys-primary)` en vez del índigo hardcodeado (`#3f51b5`) que quedaba huérfano del resto del sistema.
  - **`DashboardLayoutComponent`:** el sidenav oscuro ahora usa `var(--mat-sys-inverse-surface)`/`var(--mat-sys-inverse-on-surface)` en vez de un azul marino hardcodeado — se adapta automáticamente si la paleta cambia en el futuro. El acento del link activo y el ícono de marca usan `var(--mat-sys-inverse-primary)` (token pensado específicamente para acentos sobre superficies oscuras). El contenido principal pasa de un gris plano (`#f4f7fa`) a `var(--mat-sys-surface-container-low)`.
  - **`HomeComponent` (dashboard principal):** las cards de resumen (Ingresos/Gastos/Balance) eran texto plano sin jerarquía. Se les agregó un ícono con badge circular de color (mismo lenguaje visual que ya usaban los íconos de la lista de transacciones desde el Paso 16), hover con elevación sutil, y radios de esquina consistentes (16px) con el resto de la app. El contenedor del gráfico pasó de `<div>` a `mat-card` para heredar el mismo estilo de superficie que todo lo demás.
- **Por qué no se tocó la lista/formulario de transacciones:** al revisarlos (`transaction-list.component.scss`) ya seguían un patrón razonable (cards redondeadas, badges de ícono con color, sombras suaves) — el problema de fondo estaba en login/dashboard-shell/home, no ahí.

### Paso 29: Reemplazo del Gráfico de Torta por Barras Horizontales

- **Objetivo:** el gráfico de "Gastos por Categoría" (`ngx-charts-pie-chart`, doughnut) se veía genérico/desprolijo y la leyenda se solapaba con pocas categorías — no ayudaba a entender rápido en qué se iba la plata. Se reemplazó por algo orientado a comparar magnitud con porcentajes visibles.
- **Decisión (siguiendo la skill de dataviz del proyecto):** un donut es *part-to-whole*, pero la skill marca ese caso como "el donut queda deprioritizado — part-to-whole va en stacked bar". Como el objetivo real es comparar magnitud entre categorías (¿cuál se lleva más plata?), se optó por una **lista de barras horizontales rankeadas** (mayor a menor), con nombre de categoría, barra, monto y porcentaje visibles en cada fila — sin necesidad de leyenda aparte, porque cada barra ya lleva su propia etiqueta directa.
- **Paleta categórica:** se usó la paleta de referencia de 8 tonos de la skill (orden fijo, validada con `scripts/validate_palette.js` contra la superficie real de la app — pasa los 6 checks; el único WARN, contraste de texto en 3 tonos, ya está mitigado porque el color nunca se usa para texto, solo como relleno de barra/punto, y cada fila muestra monto y porcentaje como texto plano). Más de 8 categorías se pliegan en "Otros" en vez de generar un noveno color.
- **Implementación:**
  - **`HomeComponent`:** nuevo método `buildCategoryBars()` ordena las categorías por monto descendente, calcula el porcentaje sobre el total, asigna un color de la paleta fija por posición, y pliega el resto en "Otros" si hay más de 8. Se eliminó el estado `expensesByCategory`/`legendPosition` que ya no se usaba.
  - **Plantilla:** cada fila es un grid de 3 columnas (nombre con punto de color, barra, monto+porcentaje). La barra sigue los specs de la skill: grosor ≤24px, extremo redondeado en la punta y recto en la base, transición suave de ancho.
  - **Limpieza de dependencia:** `@swimlane/ngx-charts` (y su dependencia de D3) quedó sin ningún uso en el proyecto tras el reemplazo, así que se desinstaló (`npm uninstall`). Esto redujo el bundle lazy de `dashboard-routes` de ~1.33 MB a ~113 KB.

### Paso 30: Página de Gestión de Categorías y Subcategorías

- **Objetivo:** el link "Categorías" del sidenav era una ruta muerta desde el Paso 15 — el backend ya soportaba CRUD completo de categorías/subcategorías (Pasos 6 y 7), pero no había ninguna UI. El usuario las estaba creando manualmente en la base de datos.
- **Decisiones de diseño (discutidas antes de programar):**
  - **Layout — acordeón, no maestro-detalle:** una sola columna de categorías que se despliegan para mostrar sus subcategorías in-line (`mat-accordion` + `mat-expansion-panel`), con las acciones (crear subcategoría, editar, eliminar) directamente en el header de cada panel. Se eligió sobre un layout de dos columnas por ser más simple, más consistente con el patrón mobile-first ya usado en `TransactionListComponent`, y porque no hay tanta profundidad de datos como para justificar un panel de detalle aparte.
  - **Carga perezosa de subcategorías:** en vez de traer todas las subcategorías de todas las categorías al entrar a la pantalla, cada panel dispara `getSubcategoriesByCategory(categoryId)` recién la primera vez que se expande (evento `(opened)`), cacheando el resultado en `subcategoriesByCategory` para no repetir la llamada al volver a expandir.
  - **Borrado seguro (requería tocar el backend):** al planificar se detectó que `Subcategory → Category` tiene `onDelete: Cascade` en el schema, pero `Transaction → Subcategory` **no** — así que borrar una categoría/subcategoría que (o cuyas subcategorías) ya tiene transacciones asociadas rompía con un error 500 crudo de Postgres (violación de FK, código Prisma `P2003`). Se agregó manejo explícito en `CategoryService.deleteCategoryById` y `SubcategoryService.deleteSubcategoryById` (backend), mismo patrón que ya usaba `AuthService.signup` para el email duplicado (`P2002`): capturar `PrismaClientKnownRequestError` con código `P2003` y relanzar como `ConflictException` con un mensaje entendible ("No se puede eliminar: tiene transacciones asociadas").
- **Implementación:**
  - **Servicios frontend:** `CategoryService` y `SubcategoryService` (que antes solo tenían el `GET` usado por el formulario de transacciones) ahora exponen `create*`/`update*`/`delete*`, siguiendo el mismo estilo que `TransactionService`.
  - **`NameFormDialogComponent`** (nuevo, `shared/components/`): diálogo genérico de un solo campo de texto, reutilizado tanto para crear/editar categorías como subcategorías (recibe `title`/`label`/`initialValue` por `MAT_DIALOG_DATA` y devuelve el nombre validado por `afterClosed()`) — evita duplicar cuatro componentes casi idénticos.
  - **Borrado:** se reutilizó `ConfirmDialogComponent` (ya existente desde el Paso 21) tal cual, sin cambios.
  - **`CategoriesComponent`** (`dashboard/pages/categories/`, nueva ruta `/dashboard/categories` en `dashboard.routes.ts`, con lo que el link del sidenav deja de ser una ruta muerta): reactivo a `WalletContextService.activeWallet$` igual que `HomeComponent`/`TransactionListComponent`; maneja el estado de expansión/carga por categoría y delega éxito/error a `NotificationService` (los mismos modales de éxito/error del Paso 27 — incluyendo el mensaje de "tiene transacciones asociadas" cuando corresponde).
  - **Sin cambios necesarios en el formulario de transacciones:** `TransactionFormComponent` ya consulta `CategoryService`/`SubcategoryService` en vivo cada vez que se abre el diálogo, así que cualquier categoría/subcategoría creada desde la nueva pantalla aparece automáticamente en el `select` sin tocar ese componente.
  - **`MATERIAL_MODULES`:** se agregaron `MatExpansionModule` y `MatTooltipModule`, usados por primera vez en esta pantalla.
- **Ajustes tras probarlo:**
  - **Contraste del texto del sidenav:** al probar se notó que el texto de los links (`Dashboard`, `Transacciones`, etc.) casi no se veía sobre el fondo oscuro. Causa: `mat-list-item` pinta su texto/ícono con tokens propios de Material (`--mdc-list-list-item-label-text-color`, etc.) aplicados directamente sobre el elemento interno, no heredados del `<a>` — así que el `color` puesto a mano en el selector `a` nunca ganaba. Se corrigió con `@include mat.list-overrides(...)` (la API de theming de Material, no CSS a mano) para fijar el color de texto/ícono en reposo, hover y foco, más una transición suave de `background-color` en hover que antes no existía.
  - **Ancho de la pantalla de Categorías — de acordeón a grilla:** primero se probó solo ensanchar el contenedor del acordeón (`max-width: 720px` → `1100px`), pero seguía sin sentirse "lleno" en pantallas anchas. Se optó entonces por reemplazar el acordeón por una **grilla responsive de cards** (`grid-template-columns: repeat(auto-fill, minmax(300px, 1fr))`, sin `max-width` fijo en el contenedor) — cada categoría es una card con sus subcategorías listadas siempre visibles adentro (ya no hace falta expandir/colapsar). Esto también cambió la estrategia de carga: en vez de cargar las subcategorías de una categoría recién al expandir su panel (`(opened)`), ahora se cargan todas en paralelo apenas llegan las categorías, porque en la grilla todo está a la vista de entrada. `MatExpansionModule` quedó sin uso tras el cambio y se sacó de `MATERIAL_MODULES`.
  - **Orden de transacciones (bug):** `GET /transactions` ordenaba solo por `date` (la fecha que elige el usuario al crear la transacción). Al probar, una transacción recién creada no aparecía como la primera de la lista cuando había otras con la misma fecha — Postgres no garantiza el orden entre filas empatadas sin un criterio de desempate. Se agregó `createdAt` como segundo criterio (`orderBy: [{ date: 'desc' }, { createdAt: 'desc' }]`), así entre transacciones con la misma fecha, la creada más recientemente queda primera.
  - **Orden de categorías/subcategorías (decisión, no bug):** al probar la pantalla nueva se notó que una subcategoría recién creada ("Feria" en "Alimentación") no aparecía primera — a diferencia de las transacciones, acá no era un bug: `CategoryService`/`SubcategoryService` ordenaban a propósito por `name: 'asc'` desde los Pasos 6-7 (útil para encontrar una categoría en una lista larga). Se decidió priorizar consistencia con el comportamiento de "más reciente primero" que ya tienen las transacciones, y se cambió a `orderBy: { createdAt: 'desc' }` en ambos servicios. Esto también cambia el orden de las categorías/subcategorías en los `select` del formulario de transacciones y de los filtros, porque reutilizan los mismos endpoints.

### Paso 31: Alerta de Gasto del Mes ("carita" de estado)

- **Objetivo:** primer paso del roadmap "MVP para uso en pareja" (alertas de gasto, metas de ahorro, colaboración en wallet compartida) — se priorizó esta por ser la más rápida de tener funcionando. Mostrar en el dashboard, de un vistazo, si el gasto del mes está bien encaminado respecto a lo que entró, con una cara (🙂/😐/🙁/😡) según el porcentaje.
- **Decisión de diseño — resumen mensual separado del resumen histórico:** `DashboardService.getWalletSummary` (`/dashboard/summary`, usado por las cards de Ingresos/Gastos/Balance) suma transacciones de **toda la vida de la wallet** — es el balance histórico y no se tocó. Para "cuánto gasté este mes" hacía falta algo distinto, así que se agregó un endpoint nuevo (`GET /dashboard/monthly-summary`) en vez de mezclar ambos conceptos en el mismo método.
  - `DashboardService.getMonthlySummary(userId, walletId)`: suma INCOME/EXPENSE filtrando `date >= inicio del mes actual`, devuelve `{ totalIncome, totalExpense, percentageSpent }`. `percentageSpent` es `null` cuando no hay ingresos cargados ese mes (evita división por cero y le da a la UI un estado distinto de "0% gastado").
- **Frontend (`HomeComponent`):** función pura `buildSpendingMood(percentage)` mapea el porcentaje a un ícono de Material (`sentiment_very_satisfied` / `sentiment_satisfied` / `sentiment_dissatisfied` / `sentiment_very_dissatisfied` / `sentiment_neutral` si no hay datos) + un color de una **paleta de estado fija** (verde/amarillo/naranja/rojo — la misma paleta reservada de la skill de dataviz usada en el resto del proyecto, que nunca sigue el tema de la app) + un mensaje. Umbrales: <50% tranquilo, 50-80% atención, 80-100% cuidado, >100% te pasaste.
- **Por qué no se reutilizó el color del tema:** un estado (bien/mal) no debe depender de la paleta de marca — si cambia el verde/violeta del tema a futuro, la semántica de "estás gastando demasiado" tiene que seguir siendo roja sí o sí. Es la regla de "status colors are reserved, nunca siguen el theme" de la skill de dataviz.
- **Bug relacionado encontrado al probar:** la card de "Balance" del Paso 28 (rediseño visual) coloreaba el monto siempre con `var(--mat-sys-primary)` (verde del tema), incluso con balance negativo — mismo error de fondo que motivó este paso: un valor con significado bien/mal no puede depender solo del color de marca. Se agregó una clase `.negative` condicional (`summary.balance < 0`) que fuerza rojo cuando el balance es negativo.

### Paso 32: Separar Dashboard en "Este mes" vs. "Histórico" + Aviso de Inversión

- **Objetivo:** al usar la carita del Paso 31 se detectó una ambigüedad real: las cards "Ingresos Totales"/"Gastos Totales"/"Balance" (Paso 14) son **históricas** (desde siempre), pero se mostraban justo al lado de la carita, que es **mensual** — un usuario podía ver "Balance: $2.000.000" y "gastaste el 90%" y sentir que la información se contradice, cuando en realidad hablan de períodos distintos (plata ahorrada de meses anteriores vs. qué tan ajustado vas este mes).
- **Decisión — dos secciones con alcance temporal explícito, sin endpoint nuevo:**
  - **"Este mes"**: la carita + tres cards nuevas (Ingresos del mes / Gastos del mes / Balance del mes), todas derivadas de `monthlySummary` (Paso 31) — `monthlyBalance = totalIncome - totalExpense` se computa en el frontend, no hace falta tocar el backend.
  - **"Histórico"**: las tres cards originales (ahora explícitamente tituladas "Ingresos Totales" / "Gastos Totales" / "Balance Total"), sin cambios de datos — vienen de `getWalletSummary` como siempre.
  - Cada sección tiene un `<h2>` + una leyenda chica aclarando el alcance ("Movimiento del mes en curso" / "Desde que empezaste a usar esta cartera"), separadas visualmente con un borde inferior — así el usuario nunca tiene que inferir a qué período corresponde un número.
- **Aviso de inversión (nuevo, simple a propósito):** si el balance histórico supera $500.000 (`INVESTMENT_TIP_THRESHOLD`, constante en el componente), aparece un banner en la sección "Histórico" sugiriendo invertir parte del saldo ocioso. Es deliberadamente simple — no hay configuración de umbral ni categoría "Inversiones" involucrada, solo una sugerencia basada en el balance histórico total.
- **Decisiones descartadas:**
  - **Botón de "reset/reiniciar wallet"**: se decidió NO construirlo. Es una wallet compartida entre dos personas — un borrado masivo sin deshacer representa más riesgo (podés destruir el historial del otro por error) que valor real, dado que ya existe borrado individual con confirmación (Paso 21). Para limpiar datos de prueba, Prisma Studio es la herramienta correcta (fuera del alcance de un click accidental en la UI).
  - **Campo de "sueldo" separado de las transacciones**: se decidió NO agregarlo. El % de gasto ya se calcula sumando todas las transacciones tipo Ingreso del mes: agregar un campo de sueldo aparte duplicaría el modelo de datos y crearía dos lugares distintos para registrar plata que entra. Cargar el sueldo (o cualquier otro ingreso) como transacción tipo Ingreso ya es el flujo correcto.
- **Ajuste tras probarlo — nombre del mes dinámico:** los labels "Ingresos del mes"/"Gastos del mes"/"Balance del mes" ahora muestran el mes actual en vez de la palabra genérica "mes" (ej. "Gastos de Agosto"). `currentMonthLabel` se calcula una vez en el componente con `formatDate(new Date(), 'MMMM', 'es-CL')` (mismo locale `es-CL` que ya usa el resto de la app, Paso 17) y se capitaliza a mano, ya que Angular no capitaliza los nombres de mes en español por defecto.

### Paso 33: Gráfico de Ingresos por Categoría

- **Objetivo:** al crear una categoría "Ingresos" con subcategorías, el usuario notó que no aparecía en el gráfico de "Gastos por Categoría" — correcto, porque ese endpoint filtra `type: EXPENSE` a propósito, pero no existía el equivalente para ingresos.
- **Backend — DRY en vez de copiar el método:** `DashboardService.getExpensesByCategory` y el nuevo `getIncomeByCategory` comparten toda la lógica de agrupar por subcategoría y enriquecer con el nombre de la categoría; se extrajo a un privado `getAmountsByCategory(walletId, type)` parametrizado por `TransactionType`, y ambos métodos públicos son ahora una línea cada uno. Nuevo endpoint `GET /dashboard/income-by-category`.
- **Frontend — componente compartido en vez de duplicar el markup:** la lista de barras horizontales (puntito de color + barra + monto + porcentaje) se extrajo de `HomeComponent` a `CategoryBarsComponent` (`shared/components/category-bars/`, standalone, recibe `title`/`bars` por `@Input()`), porque iba a necesitarse dos veces (gastos e ingresos) con el mismo look. `HomeComponent` ahora solo arma los datos (`expenseCategoryBars`/`incomeCategoryBars`, ambos con el mismo `buildCategoryBars()` genérico que ya existía) y las renderiza una al lado de la otra en una grilla responsive (`repeat(auto-fit, minmax(320px, 1fr))`).
- **Ajuste tras probarlo — ingresos por subcategoría, no por categoría:** al probarlo, el gráfico de ingresos mostraba nombres de categoría ("Ingresos", "Deporte", "Hogar") en vez de las subcategorías reales ("Remuneraciones", "Extras") que el usuario había definido. Tenía sentido para gastos (pocas categorías grandes: Alimentación, Transporte...) pero no para ingresos, que suelen vivir todos bajo una sola categoría con el detalle real en las subcategorías — agrupar por categoría los mezclaba en un solo bloque sin decir nada. Se generalizó `getAmountsByCategory` a `getAmountsBreakdown(walletId, type, groupLevel)`, con `groupLevel: 'category' | 'subcategory'`: gastos sigue agrupando por categoría, ingresos ahora agrupa por subcategoría. El título del gráfico en el frontend pasó de "Ingresos por Categoría" a "Ingresos por Subcategoría" para reflejarlo.

### Paso 34: Saludo al Usuario en el Toolbar

- **Objetivo:** el toolbar mostraba el nombre de la wallet activa como único texto ("Personal"), sin ningún saludo personalizado ni aclaración de que ese texto representa la cartera en la que estás parado — se sentía frío/genérico para una app pensada para usarse en pareja.
- **Implementación:**
  - **`WalletContextService`:** se agregó un tercer `BehaviorSubject` (`currentUserSubject`, expuesto como `currentUser$`) que guarda el `User` completo devuelto por `getMe()` — antes `loadUserWallets()` descartaba todo excepto las wallets. No hizo falta ninguna llamada HTTP nueva, el dato ya venía en la respuesta que se pedía de todos modos.
  - **`DashboardLayoutComponent`/toolbar:** se agregó un bloque "¡Hola, {{ nombre }}!" (con `user.email` como respaldo si no cargó nombre) a la izquierda del selector de wallet, y el botón del selector pasó de mostrar solo el nombre a "Cartera: {{ nombre }}" para que quede explícito qué es ese texto.
  - **Responsive:** en pantallas angostas (`max-width: 700px`) el saludo se oculta y solo queda el selector de wallet, que es lo accionable — mismo criterio mobile-first que ya se usa en otras partes de la app (ej. el FAB de transacciones, Paso 16).

### Paso 35: Wallets Compartidas — Crear e Invitar

- **Objetivo:** el modelo de datos soporta wallets compartidas desde el Paso 5 (`WalletType.SHARED`, `WalletMembership` con roles OWNER/MEMBER), pero nunca existió ninguna forma de **crear** una ni de agregar a un segundo miembro — solo se creaba automáticamente una wallet personal en el signup. Sin esto, la wallet compartida era infraestructura sin usar: la razón de ser del proyecto (usarlo en pareja) no era alcanzable todavía.
- **Decisiones de diseño:**
  - **No hace falta una pantalla/dashboard aparte para la wallet compartida.** El selector de wallet del toolbar (Paso 24) y el patrón reactivo de `WalletContextService` (Paso 22-23) ya hacen que Dashboard/Transacciones/Categorías se recalculen solos según la wallet activa — una wallet compartida es simplemente una opción más en ese mismo selector, sin construir nada nuevo para "entrar" a ella.
  - **Alta directa, sin flujo de invitación pendiente/aceptar.** Al crear la wallet compartida, se agrega a la persona invitada de una (busca por email entre usuarios existentes) — no hay estado "invitación pendiente" ni notificación. Si el email no tiene cuenta, error claro pidiendo que se registre primero. Para dos personas de confianza que van a coordinar por afuera, un sistema de invitaciones con tokens/emails es complejidad que no aporta al MVP.
  - **Permisos parejos entre OWNER y MEMBER**, no distinción por rol. Al plantear el flujo se detectó que categorías/subcategorías (crear/editar/borrar) y transacciones (editar/borrar) exigían `ownerRequired: true` — es decir, un MEMBER invitado a una wallet compartida no podría haber creado categorías propias ni editado sus propias transacciones. Se sacó esa restricción en los tres servicios (`CategoryService`, `SubcategoryService`, `TransactionService`): ahora alcanza con ser miembro de la wallet, cualquier rol, para todas esas acciones. `checkWalletMembership(..., ownerRequired)` se mantiene con soporte para restricción por OWNER a futuro (por ejemplo, para borrar la wallet completa o sacar a un miembro — no existe todavía), pero ningún llamado actual lo usa.
  - **No hay sincronización en tiempo real.** Cada quien ve los datos de la wallet compartida al cargar/refrescar una pantalla, no mientras la otra persona está escribiendo en simultáneo (no hay WebSockets). Suficiente para el caso de uso real (cada uno carga sus gastos cuando puede) y evita una complejidad técnica grande que no está en el alcance del MVP.
- **Implementación:**
  - **Backend — `WalletModule` nuevo** (`wallet.controller.ts`, `wallet.service.ts`, `dto/create-shared-wallet.dto.ts`): `POST /wallets/shared` recibe `{ name, inviteEmail }`. Busca el usuario invitado por email (404 con mensaje claro si no existe, 409 si el invitado es uno mismo), y crea la `Wallet` (`type: SHARED`) con ambas `WalletMembership` (OWNER para quien crea, MEMBER para el invitado) en una sola escritura anidada de Prisma — mismo patrón atómico que ya usaba el signup (Paso 5).
  - **Frontend — `WalletService`** (`wallet/services/`, nuevo): `createSharedWallet(...)`. **`CreateSharedWalletDialogComponent`** (`shared/components/`, nuevo): diálogo con dos campos (nombre, email) y su propia validación de email.
  - **`DashboardLayoutComponent`:** el `mat-menu` del selector de wallet ahora tiene, debajo de la lista de wallets, un separador (`MatDividerModule`, agregado a `MATERIAL_MODULES`) y un botón "Nueva wallet compartida". Al crear con éxito, se llama de nuevo a `walletContext.loadUserWallets()` (el mismo método que ya existía) para refrescar la lista sin recargar la página, y se muestra un `NotificationService.success(...)`.
- **Bug encontrado al probar — "Cerrar Sesión" invisible:** el fix de contraste del sidenav (Paso 34) aplicaba `mat.list-overrides(...)` solo dentro de `mat-nav-list`, pero el link de "Cerrar Sesión" vive en `.sidenav-footer`, un `<div>` hermano fuera de esa lista — no heredaba los tokens de color y quedaba con el texto oscuro por defecto de Material sobre el fondo oscuro del sidenav (invisible). Se subió el `@include mat.list-overrides(...)` a nivel `.sidenav` (contenedor común de `mat-nav-list` y `.sidenav-footer`) para que alcance a ambos.
- **Copiar categorías al crear la wallet compartida:** como `Category` está atada a un `walletId` específico, una wallet compartida nueva arranca sin ninguna categoría — nada se hereda de la wallet personal. Se agregó un checkbox opcional "Copiar categorías desde una wallet existente" en `CreateSharedWalletDialogComponent` (con un `mat-select` de las wallets del usuario, usando `WalletContextService.userWallets$`). El backend (`WalletService.createSharedWallet`) recibe `copyCategoriesFromWalletId` opcional en el DTO, verifica que el usuario sea miembro de esa wallet origen (no se puede copiar de una wallet ajena), y arma la creación de la nueva wallet con `categories: { create: [...] }` anidado (cada categoría con sus `subcategories: { create: [...] }`) — mismo `wallet.create` atómico de siempre, ahora con category tree incluido. Solo se copian nombres/estructura, nunca transacciones.

### Paso 36: Metas de Ahorro

- **Objetivo:** siguiente ítem del roadmap "MVP para uso en pareja" — poder definir una meta de ahorro con un monto objetivo concreto (ej. "Viaje a Bariloche: $500.000") y ver el progreso.
- **Decisión de diseño — progreso manual, no calculado automático:** se evaluó calcular el progreso a partir del balance histórico de la wallet (Paso 32), pero se descartó: con más de una meta activa a la vez, el mismo balance no puede "contar" para todas sin duplicarse, y un gasto grande haría bajar el progreso de una meta sin que eso represente la realidad (la plata ahorrada para el viaje no necesariamente se gastó). Se optó por un modelo simple y transparente: cada `SavingsGoal` tiene `targetAmount` (fijo) y `currentAmount` (arranca en 0), y el usuario **aporta manualmente** cuando quiere ("Agregar ahorro" con un monto) — sin ninguna conexión automática con transacciones o el balance.
- **Modelo de datos:** tabla `SavingsGoal` nueva (`walletId`, `name`, `targetAmount`, `currentAmount`, únicos por `(walletId, name)`), con `onDelete: Cascade` desde `Wallet` (migración `add_savings_goal`).
- **Backend — `SavingsGoalModule`** (`savings-goal.controller.ts`, `savings-goal.service.ts`, `dto/`): CRUD estándar (`POST/GET/PATCH/DELETE /savings-goals`) más un endpoint dedicado `POST /savings-goals/:id/contributions` que hace `currentAmount: { increment: amount } }` — nunca se edita `currentAmount` a mano vía el PATCH general, siempre se **suma** un aporte, para que quede claro que es un histórico acumulado y no un valor que se pueda "corregir" arbitrariamente. Mismo criterio de permisos parejos del Paso 35 (cualquier miembro de la wallet puede crear/aportar/editar/borrar, sin distinción OWNER/MEMBER).
- **Frontend:** nueva página `/dashboard/goals` (`SavingsGoalsComponent`, link "Metas de Ahorro" en el sidenav) con una grilla de cards — cada una con nombre, barra de progreso (verde cuando llega al 100%, con un ícono de check), montos actual/objetivo, y botones de "Agregar ahorro", editar y eliminar. Dos diálogos nuevos y chicos: `SavingsGoalFormDialogComponent` (crear/editar: nombre + monto objetivo, mismo patrón `isEditMode` de `TransactionFormComponent`) y `ContributeDialogComponent` (un solo campo: monto a agregar). El borrado reutiliza `ConfirmDialogComponent` tal cual, sin cambios.

### Paso 37: Sidenav Responsive (bug de mobile)

- **Objetivo:** al probar en viewport mobile (simulado, Samsung Galaxy S8+ 360px) se detectó que el sidenav estaba mal configurado para pantallas chicas: `mode="side"` fijo y `isSidenavOpened = true` por defecto sin importar el tamaño de pantalla. En `mode="side"` el sidenav **empuja** el contenido en vez de superponerse — con un ancho fijo de 250px sobre una pantalla de 360px, ocupaba ~70% del ancho permanentemente, y el botón de hamburguesa solo alternaba abierto/cerrado empujando el contenido más, en vez de comportarse como un menú desplegable típico de mobile.
- **Fix — patrón responsive estándar de Angular Material con `BreakpointObserver`** (`@angular/cdk/layout`, ya disponible como dependencia transitiva de Material, sin instalar nada nuevo):
  - `isMobile$ = breakpointObserver.observe(Breakpoints.Handset)` determina si el viewport es de tipo mobile.
  - El `mode` del sidenav ahora es dinámico vía `async` pipe: `'over'` (superpuesto, con backdrop que lo cierra solo al tocar afuera) en mobile, `'side'` (fijo, como antes) en desktop.
  - `isSidenavOpened` **no** se liga directo a `isMobile$` en el template (eso pisaría el toggle manual del usuario en cada ciclo de detección de cambios) — se actualiza vía una suscripción en el constructor cada vez que cambia el breakpoint (abierto en desktop, cerrado en mobile), y sigue siendo un `[(opened)]` de dos vías para que el botón de hamburguesa lo seguir alternando manualmente en cualquier momento.
  - Nuevo `onNavLinkClick(sidenav)`: al tocar un link del menú en mobile (`mode === 'over'`), cierra el sidenav automáticamente — en desktop (`mode === 'side'`) no hace nada, porque ahí el menú debe quedar siempre visible.

### Paso 38: Tres bugs de mobile encontrados al probar en viewport chico

- **Nombre inconsistente en el toolbar:** el toolbar decía "Financial Tracker" en texto plano, mientras el sidenav y el login (desde el Paso 28) usan "FinTrack" + el ícono `savings` como marca. Eran dos nombres de app distintos conviviendo. Se unificó: el toolbar ahora muestra el mismo ícono + "FinTrack" que el resto de la app.
- **FAB de "Añadir Transacción" fuera de pantalla en mobile:** el botón flotante tenía `position: absolute` dentro de un `:host { position: relative; height: 100% }` — pero el contenido real (filtros + lista de transacciones) suele ser más alto que la pantalla, así que "abajo del todo" significaba abajo del contenido completo, no de lo visible. Cambiado a `position: fixed`, que se ancla al viewport sin importar cuánto scroll haya.
- **Panel de filtros ocupando toda la pantalla en mobile:** los 4 filtros apilados verticalmente (Tipo, Rango de Fechas, Categoría, Subcategoría) tapaban la lista de transacciones antes de que se viera ninguna. Se agregó un botón "Filtros" con flecha (`toggleFilters()`) que colapsa/expande el panel — arranca **colapsado en mobile y expandido en desktop** (decidido una sola vez al entrar con `BreakpointObserver.observe(Breakpoints.Handset)`; después el usuario lo maneja a mano con el botón, en cualquier tamaño de pantalla).

### Paso 39: Preparación para Despliegue y PWA

- **Objetivo:** hasta este punto la app solo corría contra `localhost` — para desplegarla en un hosting real y poder instalarla como PWA en un celular hacían falta tres cosas que no existían: URLs de API configurables por entorno, CORS configurable, y el service worker/manifest de una PWA.
- **URL de API centralizada:** los 8 servicios del frontend (`auth`, `dashboard`, `wallet`, `category`, `transaction`, `savings-goal`, `subcategory`, `user`) tenían cada uno su propio `private apiUrl = 'http://localhost:3000'` hardcodeado — un problema real para mobile, porque `localhost` en el teléfono apunta al teléfono mismo, no al servidor. Se creó `src/environments/environment.ts` (dev) y `environment.prod.ts` (prod, con un placeholder de URL a completar cuando se conozca el backend desplegado), con `fileReplacements` en `angular.json` para que el build de producción use el archivo correcto. Los 8 servicios ahora importan `environment.apiUrl` en vez de tener el string propio.
- **CORS configurable + fix de bug:** `main.ts` tenía `origin: 'http://localhost:4200'` fijo y un typo (`Credentials` en mayúscula en vez de `credentials`, que Nest/Express ignoraba silenciosamente en vez de aplicar). Se cambió a `origin: process.env.FRONTEND_URL ?? 'http://localhost:4200'` (así el dominio de producción se configura por variable de entorno sin tocar código) y se corrigió el typo.
- **PWA con el schematic oficial (`ng add @angular/pwa`):** generó `ngsw-config.json`, `public/manifest.webmanifest`, íconos placeholder, y registró `provideServiceWorker(...)` en `app.config.ts` (activo solo fuera de `isDevMode()`, así no interfiere con el desarrollo local). Dos ajustes necesarios después de correrlo:
  - El `npm install` del schematic falló por un choque de versión (`@angular/service-worker` resolvía a `19.2.25`, el resto del proyecto está fijo en `19.2.14`) — se instaló la versión exacta `19.2.14` para mantener todos los paquetes de Angular en la misma línea.
  - El schematic crea los archivos bajo `public/`, una carpeta que este proyecto no tenía configurada en `assets` de `angular.json` (usa la convención más vieja de `src/assets`) — sin el ajuste, el manifest y los íconos quedaban afuera del build final. Se agregó `{ "glob": "**/*", "input": "public", "output": "/" }` a `assets` (la forma de objeto, porque `public` no vive dentro de `sourceRoot` como exige la forma de string simple).
  - `manifest.webmanifest` y el `<title>` de `index.html` tenían el nombre genérico del proyecto Angular ("frontend") en vez de la marca real de la app — se corrigieron a "FinTrack", y se agregó `theme_color`/`background_color` al manifest tomando el verde real del tema (`#026e00`, leído del CSS generado, `--mat-sys-primary`).
  - **Íconos con la marca real:** los 8 archivos generados por el schematic eran el logo genérico de Angular. Se reemplazaron por un ícono propio — mismo glyph "savings" (chanchito) que ya se usa en `mat-icon` en el sidenav/login, sobre el mismo degradé `135deg` verde→violeta (`#026e00` → `#7d00fa`) del `hero-banner` de login/registro (Paso 28/38) — para que el ícono de instalación de la PWA sea consistente con el resto de la marca. Generado con `sharp` (Node) a partir de un SVG compuesto (glyph oficial de Material Symbols + fondo degradado), en los mismos 8 tamaños que ya esperaba `manifest.webmanifest`.
- **Títulos de página en negro plano (bug encontrado probando en el celu):** ningún `h1`/`h2` de página tenía `color` propio — heredaban el negro por defecto del navegador (`transaction-list.component.scss` ni siquiera tenía una regla `h1`). Contra el fondo verde del toolbar y el resto de la identidad visual (Pasos 28/34/38), se sentía apagado y desconectado de la marca. Se agregó `color: var(--mat-sys-primary)` a los títulos principales de cada página (Dashboard, Transacciones, Categorías, Metas de Ahorro) y a los subtítulos de sección ("Este mes"/"Histórico" en el dashboard, "Gastos por Categoría"/"Ingresos por Subcategoría") — mismo verde que ya usa el toolbar y el link activo del sidenav, en vez de negro genérico. También se aplicó al `mat-card-title` de login/registro ("Bienvenido"/"Crear cuenta"), que había quedado afuera de esa pasada.
- **El toolbar nunca tuvo fondo verde de verdad (bug real, no caché):** durante varias vueltas se atribuyó a caché del service worker que el toolbar (menú hamburguesa, marca, saludo, selector de wallet) se viera en negro sobre fondo claro en vez de blanco sobre verde — pero al comparar hashes exactos de los bundles servidos en producción contra un build local recién hecho, se confirmó que el deploy estaba al día: el problema era real. Revisando el código fuente de Angular Material: `color="primary"` en `<mat-toolbar>` no pinta nada por sí solo con la API de theming que usa el proyecto (`mat.theme(...)`, un solo mixin a nivel `html`) — la regla `.mat-toolbar.mat-primary` que da el fondo de color solo se genera si además se incluye `mat.toolbar-theme($theme)` (o el equivalente `all-component-themes`), algo que nunca se agregó. O sea, el toolbar **jamás** tuvo fondo verde real en ningún ambiente — lo que se veía "verde" en pantallas anteriores probablemente eran capturas de estados intermedios o la memoria visual del usuario, no el comportamiento real. Se pintó el fondo y el color de texto a mano con los tokens del tema (`background-color: var(--mat-sys-primary); color: var(--mat-sys-on-primary);` en el propio `mat-toolbar`) — el ícono del menú, el ícono/texto de marca, el saludo y el selector de wallet heredan `color` normalmente (a diferencia de `mat-list-item`, un `mat-icon-button` simple no tiene tokens propios que peleen con la herencia), así que no hizo falta tocarlos aparte. De paso se subió un poco el tamaño de fuente del saludo/selector de wallet (0.95rem → 1.05rem, marca 1.15rem → 1.3rem), a pedido.

### Paso 40: Sesión no se cerraba sola al vencer el JWT

- **Objetivo:** el JWT vence a los 60 minutos en el backend (Paso 3), pero el frontend nunca manejaba ese vencimiento — `authGuard` solo comprueba que *exista* un token en `localStorage`, no que siga siendo válido, y `authInterceptor` solo lo adjuntaba a las peticiones sin reaccionar a un 401. Resultado: dejando la pestaña abierta pasado ese tiempo, la app quedaba en un estado roto en silencio (datos que no cargan, formularios que no guardan) en vez de avisar y volver a login.
- **Decisión — manejar el 401 en el interceptor global, no con un timer de inactividad:** en vez de armar un sistema de detección de inactividad del lado del cliente (más complejidad, y termina duplicando lo que el vencimiento del JWT ya garantiza del lado del servidor), `authInterceptor` ahora intercepta cualquier respuesta 401: si la petición llevaba un token (o sea, no es un intento de login/signup con credenciales incorrectas, que ya maneja su propio formulario), limpia `localStorage`, muestra `NotificationService.error('Tu sesión expiró...')` y redirige a `/auth/login`.
- **Costo aceptado:** al vivir en un interceptor global (registrado desde el arranque de la app, no perezoso), `NotificationService`/`AlertDialogComponent` pasan a formar parte del bundle inicial en vez de cargar solo con las rutas del dashboard — subió el bundle inicial ~63KB, superando el budget de warning de Angular (500KB). Se ajustó el budget a 600KB en `angular.json`: sigue muy lejos del límite real de error (1MB), y el aviso de sesión vencida vale ese costo.

### Paso 41: Español Neutro/Chileno en vez de Voseo Argentino

- **Objetivo:** varios textos de la app (frontend y backend) habían quedado escritos con voseo argentino ("tenés", "podés", "Registrate", "Volvé", "Ingresá", "Pedile", "empezá", etc.) en vez de español neutro latinoamericano/chileno ("tienes", "puedes", "Regístrate", "Vuelve", "Ingresa", "Pídele", "empieza"). Se corrigieron todas las instancias encontradas, tanto en texto de UI (templates, mensajes de `NotificationService`, validaciones) como en mensajes de error del backend que llegan directo a la UI (`WalletService`).
- **Cómo se encontraron:** búsqueda sistemática por patrones de voseo (verbos terminados en `-ás`/`-és`/`-ís` con tilde, imperativos como `-á`/`-é`/`-í` sueltos, y palabras como "vos") en todo `frontend/src` y `backend/src`, filtrando falsos positivos (palabras normales del español que también terminan en vocal acentuada, como "está", "así", "más", "después").
- **Dockerfile no aplicaba migraciones (bug real, no solo de despliegue):** el `CMD` final era `node dist/main` a secas — en un despliegue nuevo, contra una base de datos vacía, la app arrancaría sin ninguna tabla creada. Se copió `prisma/` (schema + migraciones) a la etapa de producción de la imagen, y el `CMD` pasó a `sh -c "npx prisma migrate deploy && node dist/main"` — aplica las migraciones pendientes (nunca genera migraciones nuevas ni pide confirmación, a diferencia de `migrate dev`) antes de arrancar el servidor. Verificado localmente: `docker compose up -d --build` reconstruyó la imagen, corrió `migrate deploy` (detectó las 3 migraciones ya aplicadas, sin cambios) y la app arrancó normal con todas las rutas.
- **Login/Registro con look de "ventana minimizada" en mobile:** la card de login/registro tenía `max-width: 400px` con padding alrededor y bordes redondeados incluso en pantallas de 320-400px de ancho, dejando ver el fondo degradado como un marco — se sentía como una ventana flotando chica en el medio, no como una pantalla de app. Se agregó una media query (`max-width: 600px`) en `login.component.scss` y `register.component.scss` que saca el `max-width`, el padding del contenedor, el `border-radius` y la sombra, y fija la card a una altura fija (probado en vivo desde el inspector del navegador, `height: 85vh` quedó mejor que `100vh` — deja un respiro abajo en vez de pegar la card a los dos bordes) en mobile; en desktop no cambia nada.
  - **Ajuste tras probarlo — el banner del gradiente debe crecer, no quedar fijo:** con la card a pantalla completa, el `.hero-banner` seguía con su padding fijo del diseño de desktop, dejando un espacio vacío entre el gradiente y el borde superior real de la pantalla. Se le agregó `flex: 1` (la card ya es `display: flex; flex-direction: column`) para que el banner absorba todo el espacio sobrante hacia arriba — el formulario abajo mantiene su alto natural, el gradiente ocupa el resto. Dentro de ese espacio más grande, el ícono y el texto de marca también se agrandaron (`hero-icon` 48px→88px, `hero-brand` 1.5rem→2.25rem) para que se sientan proporcionados al nuevo tamaño del banner.

### Paso 42: Eliminar Wallets + Cierre de Sesión por Inactividad

- **Objetivo — eliminar wallets:** con la app en producción y wallets compartidas ya en uso (Paso 35), hacía falta una forma de deshacer una wallet creada por error o que ya no se usa. El riesgo principal es de datos: borrar la wallet equivocada, o dejar a un usuario sin ninguna wallet activa.
- **Reglas de negocio:** solo quien tiene rol `OWNER` puede eliminar la wallet (un `MEMBER` de una wallet compartida no puede eliminarla, solo su creador); no se puede eliminar la única wallet que le queda al usuario (bloqueado con `409 Conflict` antes de tocar la base de datos); si la wallet tiene transacciones registradas, el diálogo de confirmación lo advierte explícitamente en vez de borrar en silencio.
- **Backend (`WalletService`):** `getMyWallets(userId)` devuelve las wallets del usuario junto con su rol y `transactionCount` (vía `_count` de Prisma) — la UI necesita ambos datos para decidir si mostrar el botón de eliminar y con qué advertencia. `deleteWallet(userId, walletId)` verifica la membresía y el rol, cuenta las wallets del usuario para bloquear el caso de "única wallet", y delega el borrado en cascada ya definido en el schema de Prisma (`Wallet → Category → Subcategory` y `Wallet → Transaction`/`SavingsGoal`, todos `onDelete: Cascade`) — no hace falta borrar cada tabla a mano.
- **Frontend:** el menú de selección de wallet en el toolbar (`dashboard-layout`) gana un ícono de basurero junto a cada wallet, visible solo si el usuario es `OWNER` de esa wallet y tiene más de una. Al confirmar (`ConfirmDialogComponent`, con mensaje distinto según `transactionCount`), se llama a `deleteWallet` y se recargan tanto la lista local (`myWallets`) como el estado global (`WalletContextService.loadUserWallets()`) — este último ya reasigna sola la wallet activa a la primera de la lista restante en cada carga, así que no hace falta lógica extra para el caso de haber eliminado la wallet que estaba activa.
- **Objetivo — cierre de sesión por inactividad:** el Paso 40 ya maneja el vencimiento del JWT (60 min) reaccionando a un 401, pero un celular o notebook compartido (el caso de uso principal de la app, entre dos personas) puede quedar con la sesión abierta y visible mucho antes de que el token expire. Se agrega un cierre de sesión del lado del cliente a los 5 minutos sin actividad, más corto que el vencimiento del token.
- **Implementación:** en `DashboardLayoutComponent`, un observable combina los eventos `mousemove`, `keydown`, `click`, `scroll` y `touchstart` sobre `document` (`merge` de RxJS); cada evento reinicia un `timer` de 5 minutos vía `switchMap` (que cancela el timer anterior al llegar un evento nuevo). Si el timer llega a completarse sin que ocurra ningún evento en el medio, se dispara el cierre de sesión con un aviso (`NotificationService`) y redirección a `/auth/login`. Vive en el layout del dashboard (no en un servicio global) porque solo debe correr mientras hay una sesión activa — se limpia con `takeUntil(destroy$)` al destruirse el componente.

### Paso 43: Rediseño de Títulos de Sección e Ícono de Wallet

- **"Dashboard" → "Home":** la sección principal se renombró de "Dashboard Principal" a "Home" (título de página y entrada del menú lateral), con el ícono `home` — un nombre más accesible que "Dashboard" para un uso cotidiano no técnico.
- **Ícono grande junto a cada título de sección:** "Home", "Mis Transacciones", "Categorías" y "Metas de Ahorro" ahora muestran, junto al `<h1>`, el mismo ícono que ya tenían en el menú lateral (`home`, `receipt_long`, `category`, `flag`) pero a 32px y en un verde más claro (`#4caf50`) que el color del texto del título (`--mat-sys-primary`) — refuerza visualmente en qué sección está el usuario.
- **Ícono de wallet en el toolbar:** el ícono junto a "Cartera: {nombre}" pasó de 24px/blanco (se perdía contra el resto del texto del toolbar) a 28px y color café oscuro (`#3e2723`), para que se lea de inmediato como una billetera y no como un ícono genérico más.
- **Experimento de tema descartado:** se probó regenerar la paleta M3 completa de la app (`ng generate @angular/material:m3-theme`) a partir del verde vivo `#4caf50` en vez de `mat.$green-palette`, para que el toolbar y los botones "primary" se vieran más brillantes. Se revirtió: el tono 40 de M3 (el que se usa para fondos sólidos con buen contraste, como el toolbar) sigue saliendo oscuro sin importar el hue de origen, así que el cambio no lograba el efecto buscado y sí desviaba el resto de la paleta (secundarios, error, etc.) de lo ya validado. El tema global se mantiene en `mat.$green-palette`/`mat.$violet-palette`; el verde vivo puntual (íconos de títulos y del sidenav) se sigue aplicando como color literal en los componentes que ya lo necesitaban, mismo patrón que el toolbar desde el Paso 28.

### Paso 44: Extracción de `PermissionsService` Compartido

- **Objetivo:** eliminar la duplicación de `checkWalletMembership` — marcada como TODO desde el Paso 7 — que para este punto ya estaba repetida en 5 servicios (`CategoryService`, `SubcategoryService`, `TransactionService`, `DashboardService`, `SavingsGoalService`), cada uno con su propia copia casi idéntica (`DashboardService` y `SavingsGoalService` omitían el parámetro `ownerRequired`, aunque su valor por defecto ya era `false` en las demás).
- **Implementación:**
  - **`PermissionsModule`/`PermissionsService`** (`backend/src/common/permissions/`): módulo nuevo que encapsula la única implementación de `checkWalletMembership(userId, walletId, ownerRequired = false)`, con la misma firma y comportamiento que ya tenían las 5 copias — verifica la `WalletMembership` vía la clave compuesta `userId_walletId`, y lanza `ForbiddenException` si no hay membresía o si se exige `OWNER` y el rol no calza.
  - **Los 5 servicios** afectados inyectan `PermissionsService` en el constructor (junto a `PrismaService`) y llaman a `this.permissions.checkWalletMembership(...)` en vez de tener su propio método privado, que se eliminó de cada uno junto con los imports (`ForbiddenException`, `MembershipRole`) que quedaron sin uso donde correspondía.
  - **Los 5 módulos** correspondientes (`CategoryModule`, `SubcategoryModule`, `TransactionModule`, `DashboardModule`, `SavingsGoalModule`) agregan `PermissionsModule` a su array `imports`, siguiendo el mismo patrón ya usado para `PrismaModule`.
- **Por qué un módulo de Nest en vez de una función suelta o un método estático:** al depender de `PrismaService` inyectado, el helper necesita vivir dentro del sistema de inyección de dependencias para reutilizarse correctamente entre módulos — un `PermissionsModule` que exporta el servicio es el patrón estándar de Nest para lógica compartida entre features, el mismo que ya usa `PrismaModule` para la conexión a la base de datos.
- **Sin cambios de comportamiento:** la extracción es puramente estructural — mismas reglas de autorización, mismos mensajes de error, mismos endpoints protegidos. Verificado con `tsc --noEmit`, `npm run build` y `npm test`.

### Paso 45: Rediseño de la Alerta de Gasto del Mes (card dividida y responsive)

- **Objetivo:** la alerta de gasto del mes (Paso 31) mostraba la carita (`sentiment_*`) como un ícono grande a la izquierda + una columna de texto con un mensaje y una frase larga tipo *"Gastaste el 62% de lo que entró en Agosto ($295.000 de $475.000)"*. Era mucho texto en una sola fila, sin adaptación a mobile, y el dato clave (el % gastado) quedaba enterrado en medio de la oración. Se rediseñó para que el estado se lea de un vistazo y la card funcione bien en pantalla chica.
- **Decisión de diseño — card partida en dos paneles:**
  - **Los dos paneles ocupan mitad y mitad (`flex: 1 1 50%` cada uno).** La primera versión daba al panel de estado un ancho fijo de 190px y dejaba el de info con todo el resto, lo que en pantallas anchas dejaba mucho espacio en blanco a la derecha del texto. Con 50/50 y el contenido de cada panel centrado (vertical y horizontal), la card se ve equilibrada y no hay hueco muerto.
  - **Panel de estado (izquierda):** fondo tintado con el color de estado (`color-mix(... 12%)` sobre la superficie), con un **anillo de progreso circular** (SVG) que rodea la carita y cuyo arco representa el % del ingreso mensual ya gastado. Debajo, el % en número grande y un titular corto (`label`: "Vas tranquilo" / "Atención" / "Cuidado" / "Te pasaste" / "Sin datos") — nuevo campo agregado a la interfaz `SpendingMood`. El tinte llena toda la altura de la card (`align-items: stretch`).
  - **Panel de info (derecha):** el mensaje amistoso + una única línea corta de montos ("$295.000 gastados de $475.000 este Agosto"), ambos centrados. Se eliminó la frase larga: el % ahora lo comunican el anillo + el número, no la prosa.
  - **Jerarquía de texto del panel de info — sin negro puro:** el mensaje va en `var(--mat-sys-primary)` (el mismo verde de marca que los `<h2>` de sección), no en `on-surface` casi negro — se destaca como la línea principal sin el contraste duro del negro. La línea de montos dejó de ser un subtítulo tenue (`on-surface-variant`, 0.85rem): sube a `on-surface` 0.95rem con los dos montos en `<strong>` (700), porque "cuánto de cuánto" es un dato tan importante como el mensaje.
- **El anillo, sin cálculo de circunferencia:** los dos `<circle>` usan `pathLength="100"`, lo que normaliza la circunferencia a 100 unidades. Así `stroke-dasharray: 100` (fijo en el SCSS) y el arco se controla solo con `[style.stroke-dashoffset]="100 - moodRingPct"` — sin necesidad de calcular `2πr` ni tocar el radio real. El getter `moodRingPct` clampea a `[0, 100]` para que el arco se llene al tope, pero el **número** de % mostrado puede pasar de 100 (ej. "118%") cuando te pasaste. El SVG lleva `transform: rotate(-90deg)` para que el arco arranque arriba.
- **Paleta de estado — sin cambios de origen de verdad:** el `const STATUS_COLORS` sigue siendo el único lugar donde viven los hex (coinciden exactos con la paleta de estado de referencia de la skill de dataviz). El color se pasa al CSS como custom property (`[style.--mood-color]` en la card) y todo lo demás (arco, ícono, número, titular, tinte del panel, pista del anillo) se deriva de ahí con `var(--mood-color)` y `color-mix`, sin duplicar hex en el SCSS. Se mantiene la regla de la skill: el estado nunca depende solo del color — siempre va acompañado de la carita (ícono) y el titular (texto).
- **`flex-direction: row` explícito en la card:** `.mat-mdc-card` de Material ya viene como `display: flex; flex-direction: column`. La `.mood-card` redefine `display: flex` pero necesita también forzar `flex-direction: row`, o los dos paneles heredan el `column` de Material y quedan apilados en desktop (el `@media (max-width: 600px)` es el que vuelve a `column` para mobile).
- **Responsive con `@media (max-width: 600px)`** (mismo breakpoint que `category-bars`, `login`, `register`, `transaction-list` — el patrón del proyecto para cambios que son solo de layout; `BreakpointObserver` se reserva para cuando cambia el comportamiento). En mobile la card se apila: el panel de estado pasa a ser una franja horizontal arriba (anillo + carita junto al % y el titular, todo el grupo **centrado** en la franja — `justify-content: center` — en un wrapper `.mood-state__meta` que es `display: contents` en desktop y `flex` centrado en mobile), y el panel de info abajo (vuelve a `text-align: left` — el centrado 50/50 es solo de desktop). Ambos paneles pasan a `flex: none` para no heredar el `flex-basis: 50%` como alto cuando la card es columna. El anillo y la carita se achican (104→76px / 48→34px).
- **Caso sin ingresos (`percentageSpent === null`):** se dibuja solo la pista del anillo (sin arco), sin número de %, titular "Sin datos", y el panel de info muestra solo el mensaje "Registra tus ingresos…".
- **Ajuste de budget:** el SCSS del componente `Home` pasó de ~4 KB a ~4.15 KB con el rediseño, superando el `maximumWarning` de `anyComponentStyle` (4 KB, el default del CLI). Se subió a 6 KB en `angular.json` — sigue lejos del `maximumError` de 8 KB, mismo criterio con el que se subió el budget `initial` en el Paso 40.

### Paso 46: Limpieza de `console.log` de depuración

- Se eliminaron tres `console.log` de depuración que habían quedado olvidados en el frontend:
  - `AppComponent`: una suscripción entera en el `constructor` que solo logueaba cada cambio de cartera activa — se borró completa, junto con la inyección de `WalletContextService` (solo se usaba ahí) y los imports que quedaron sin uso. `AppComponent` queda como un shell mínimo con solo `<router-outlet>`.
  - `TransactionListComponent`: un `console.log` al abrir el diálogo de edición y otro tras eliminar una transacción. El `console.error` del branch de error de la eliminación se mantiene (log legítimo).

### Paso 47: Alta Rápida de Transacción desde el Home

- **Objetivo:** el Home es lo primero que se ve al entrar, y lo más común que alguien quiere hacer al abrir la app es registrar un gasto/ingreso recién hecho. Hasta ahora eso obligaba a ir a Transacciones primero. Se agregó un acceso directo al alta desde el propio Home.
- **Decisión — el Home sigue siendo el tablero, no la lista:** se evaluó fusionar Home y Transacciones, pero se mantuvieron separados: Home es "cómo voy" (indicadores, carita, barras por categoría, histórico) y Transacciones es "el detalle / editar / filtrar". Lo único que faltaba era poder *agregar* sin cambiar de módulo — no *ver* la lista.
- **Reutilización total del diálogo existente:** `HomeComponent.openTransactionForm()` abre el mismo `TransactionFormComponent` (como `MatDialog`, `width: 500px`, `data: { walletId }`) que ya usa `TransactionListComponent` desde el Paso 21 — sin tocar el formulario. Al cerrarse con `true` (éxito), en vez de recargar una lista se vuelve a llamar `loadDashboardData(activeWallet)` para recalcular el resumen del mes, la carita y las barras. `HomeComponent` ahora guarda `activeWallet` (antes solo lo pasaba de largo a `loadDashboardData`).
- **Ubicación — en el header, al lado opuesto del título:** el `<h1>` se envolvió en un `.page-header` flex (`space-between`), con el control de alta a la derecha, frente a "Home".
- **En mobile, el FAB de Transacciones replicado; en desktop, botón con texto:** `@media (min-width: 768px)` muestra un `mat-flat-button` "Añadir transacción"; bajo eso, el mismo `mat-fab` circular de solo ícono que usa `TransactionListComponent`. A diferencia de Transacciones, acá el FAB va anclado dentro del `.page-header` (no `position: fixed` al fondo de la pantalla): en el Home el contenido es largo (carita + resumen + dos gráficos) y un FAB flotante al fondo del scroll no se encontraba.

### Paso 48: Unificar "Este mes" e "Histórico" en un solo bloque "Resumen" con toggle

- **Problema:** el Home mostraba dos secciones apiladas ("Este mes" e "Histórico"), cada una con la misma terna de cards (Ingresos / Gastos / Balance), los mismos íconos y el mismo layout. Con una cartera recién creada los seis valores son idénticos, así que se veía como contenido duplicado y sin jerarquía.
- **Decisión — un toggle en vez de dos bloques o un colapsable:** se descartó un `mat-expansion-panel` para el histórico porque igual deja las dos vistas coexistiendo (una plegada) y mantiene dos encabezados de lo mismo. En cambio, una sola sección "Resumen" con un `mat-button-toggle-group` ("Este mes" / "Histórico") sobre una única fila de tres cards que cambia su fuente de datos. Una sola zona visual, el usuario elige el lente.
- **Estructura:**
  - La card de la carita (alerta de gasto del mes, Pasos 31/45) queda en su propia sección arriba, con encabezado `{{ mes }}` / "Cómo vas con el gasto del mes".
  - `summaryView: 'mes' | 'historico'` en `HomeComponent` (default `'mes'` — es la vista accionable; el histórico se consulta de vez en cuando). Un getter `activeSummary` devuelve `{ income, expense, balance }` desde `monthlySummary`+`monthlyBalance` o desde `summary` según el lente, o `null` mientras la llamada correspondiente no responde. El `<ng-template #loadingSummary>` cubre ese `null`.
  - El tip de inversión (saldo ocioso sobre el umbral) se muestra solo en modo `'historico'`, que es donde el dato tiene sentido.
  - Los labels de las cards pasaron de "Ingresos de Agosto" / "Ingresos Totales" a solo "Ingresos" / "Gastos" / "Balance": el toggle y el caption (`summaryCaption`) ya dan el contexto temporal, repetirlo en cada card era redundante.
- **`mat-button-toggle-group` sin `ngModel`:** binding unidireccional `[value]="summaryView"` + `(change)="summaryView = $event.value"`, para no arrastrar `FormsModule` al componente por un solo control. `hideSingleSelectionIndicator` quita el check redundante (siempre hay exactamente una opción activa). Altura compactada con el token `--mat-standard-button-toggle-height: 34px`; en `@media (max-width: 600px)` el grupo pasa a ancho completo con los dos botones `flex: 1`. Se agregó `MatButtonToggleModule` a `MATERIAL_MODULES`.
- **Sin cambios de backend:** las dos llamadas (`getMonthlySummary`, `getWalletSummary`) ya se hacían las dos en `loadDashboardData`; el toggle solo decide cuál de los dos resultados ya cargados se pinta.

### Paso 49: Fix de centrado del header y alto de la card en Login/Registro

- **Header descentrado:** `mat-card-header` es `display: flex`; con solo `text-align: center` el bloque título+subtítulo quedaba pegado a la izquierda y el título corto ("Bienvenido" / "Crea tu cuenta") se veía corrido respecto al formulario y al botón, que sí están centrados. Se agregó `justify-content: center`.
- **Card sin llenar la pantalla en mobile:** la card tenía `height: 85vh` en `@media (max-width: 600px)`, lo que dejaba una franja de fondo sin cubrir abajo — al revés de la intención declarada ("la card ocupa toda la pantalla, look de app nativa"). Se cambió a `min-height: 100vh`.
- Los dos archivos (`login.component.scss` y `register.component.scss`) son gemelos desde el Paso 28/38; el fix se aplicó igual en ambos para que no diverjan.

### Paso 50: Miembros de la Wallet Compartida Visibles en el Selector

- **Objetivo:** con wallets compartidas ya en uso (Paso 35), no había ninguna forma en la UI de ver *quién* participa de una wallet. Se necesitaba, sobre todo para no dudar si el otro miembro ya fue agregado.
- **Decisión de ubicación — dentro del menú del selector de wallet, no en el toolbar:** se evaluó un indicador siempre visible en el toolbar (al lado de "Cartera: X"), pero el toolbar ya está apretado en mobile (el saludo "¡Hola!" se oculta bajo 700px) y sumar nombres ahí lo carga. La lista de miembros vive en el `mat-menu` del selector — el mismo lugar donde ya se cambia de wallet y se crea una compartida —, como una sección "Miembros" arriba de la lista de wallets, con un `mat-divider` de separación.
- **Solo cuando la wallet activa es `SHARED`:** la sección no se renderiza para wallets personales (`*ngIf="activeWallet.type === 'SHARED' && activeWalletMembers.length"`). Al miembro que eres tú se le marca con "(tú)".
- **Backend — `GET /wallets/:id/members`:** `WalletService.getWalletMembers(userId, walletId)` verifica membresía con `PermissionsService.checkWalletMembership` (cualquier miembro puede ver la lista, sin exigir OWNER) y devuelve `{ id, name, email, role }` por miembro, ordenado por rol (OWNER primero, orden del enum). `WalletModule` pasa a importar `PermissionsModule` y `WalletService` inyecta `PermissionsService` — hasta ahora hacía sus chequeos de membresía a mano (Paso 42); este es el primer uso del servicio compartido (Paso 44) dentro de `WalletModule`.
- **Frontend — carga reactiva atada a la wallet activa:** `DashboardLayoutComponent` se suscribe a `activeWallet$`; cuando la wallet es `SHARED` llama a `getWalletMembers` y guarda el resultado en `activeWalletMembers`, cuando es personal limpia la lista. Sin llamada extra en el arranque: se dispara sola con el primer emit de `activeWallet$` y en cada cambio de wallet.
- **Estilos dentro del `mat-menu`:** las filas de miembro son `<div>` informativos, no `mat-menu-item` (no se navegan con teclado ni son accionables). El SCSS del componente les alcanza igual porque el contenido del `mat-menu`, aunque Material lo mueve a un overlay, conserva los atributos de encapsulación (`_ngcontent-*`) del template — mismo motivo por el que ya funcionaba el estilo de `.wallet-menu-row`.

### Paso 51: Fecha de Transacción como Día Calendario (fix de corrimiento por huso horario)

- **Objetivo:** al cargar un gasto con fecha "1 de septiembre" quedaba mostrado como "31 de agosto". No había ninguna restricción de fecha real (ni `[max]` en el datepicker ni validación en el backend) — era un corrimiento de un día por zona horaria, y afectaba a *toda* transacción, no solo a las del borde de mes.
- **Causa:** la columna `Transaction.date` era `DateTime` (timestamp). El frontend mandaba `"2025-09-01"`, el backend hacía `new Date("2025-09-01")` → medianoche **UTC**, se guardaba así, y el navegador (Chile, UTC-4/-3) al renderizar con el pipe `date` restaba el offset → `2025-08-31 20:00` → "31 ago". Lo mismo al reabrir el formulario de edición (`new Date(iso)` interpretado en huso local).
- **Fix — la fecha es un día, no un instante:**
  - **`schema.prisma`:** `Transaction.date` pasa a `DateTime @db.Date` (columna `DATE` de Postgres, sin hora). Migración `transaction_date_to_date_only` (`ALTER COLUMN "date" SET DATA TYPE DATE`). Los registros existentes ya estaban todos a medianoche exacta, así que el cast no corrió ninguna fecha.
  - **Frontend — helper `shared/utils/date.util.ts` (nuevo):** `isoToLocalDate(iso)` toma los primeros 10 caracteres (`YYYY-MM-DD`) y arma un `Date` a medianoche **local** (para el datepicker, que trabaja en huso local); `dateToApiString(date)` formatea a `YYYY-MM-DD` para la API. `TransactionFormComponent` usa ambos (prefill de edición y envío). `TransactionListComponent` usa `dateToApiString` en el filtro de rango — de paso se corrigió un typo real ahí: el formato era `'yyy-mm-dd'` (`mm` = minutos, `yyy` = año), que mandaba basura al backend.
  - **Display:** el pipe `date` en la lista de transacciones ahora lleva `: 'UTC'` explícito (`{{ transaction.date | date : "dd MMM yyyy" : "UTC" }}`), para leer el valor como el día calendario que es, sin reinterpretarlo en el huso del navegador.
  - **Backend — `DashboardService.getMonthlySummary`:** el límite de inicio de mes se calcula con `Date.UTC(...)` explícito en vez de `new Date(year, month, 1)` (huso local del proceso), para que la comparación contra la columna `@db.Date` (medianoche UTC) sea consistente sin importar dónde corra el servidor.
- **Fecha libre:** no se agregó ninguna restricción — el datepicker ya permite cualquier fecha pasada o futura. Con el corrimiento arreglado, elegir "1 de septiembre" ahora simplemente funciona (la transacción aparece en septiembre, no antes).

### Paso 52: Navegador de Meses (Home + Transacciones)

- **Objetivo:** la app va a reemplazar una planilla Excel de control de gastos, así que necesita moverse mes a mes (y a cualquier año) con la misma libertad de una planilla. Hasta ahora el Home mostraba siempre el mes en curso (hardcodeado con `new Date()` en el backend) o "Histórico" (todo), y la lista de transacciones traía todo sin noción de mes.
- **Estado compartido — `PeriodContextService` (`core/services/`, nuevo):** clon exacto del patrón de `WalletContextService`. Un `BehaviorSubject<Period>` (`{ year, month }`, `month` 1–12) expuesto como `activePeriod$`, con `setPeriod / prevMonth / nextMonth / goToCurrent / isCurrentMonth`. Se **persiste en `localStorage['active_period']`** (lectura/escritura envueltas en `try/catch`, con caída al mes actual) para que un refresco no te devuelva al presente. Las páginas con datos por mes se suscriben a `activePeriod$` y recargan igual que ya hacían con `activeWallet$`.
- **`MonthSelectorComponent` (`shared/components/`, nuevo):** flechas `‹ Agosto 2026 ›` + un clic en la etiqueta abre un `mat-datepicker` (`startView="multi-year"`, `(monthSelected)`) anclado a un `<input>` oculto — la receta estándar de Material para elegir solo mes/año. Botón "Ir a hoy" visible solo cuando el período no es el mes en curso. En mobile baja a su propia fila centrada (via `order` + `flex-basis: 100%`), en desktop va en línea.
- **Backend — endpoints con `year`/`month` opcionales:** `dashboard.controller.ts` agrega `@Query('year' | 'month', new ParseIntPipe({ optional: true }))` a `monthly-summary`, `expenses-by-category` e `income-by-category`. `DashboardService` gana dos helpers privados: `monthRange(year?, month?)` (rango `[gte, lt)` del mes, en `Date.UTC` explícito; sin argumentos → mes actual) y `optionalMonthRange` (igual pero devuelve `undefined` si falta año o mes). `getMonthlySummary` sin período → mes en curso (conducta previa); los dos breakdowns sin período → todo el histórico (conducta previa); con período → solo ese mes. `getWalletSummary` (el "Histórico") **no** cambia: sigue siendo all-time por diseño.
- **Frontend `DashboardService`:** helper `walletParams(walletId, period?)` que arma `?walletId=&year=&month=` con `HttpParams`; los tres métodos por mes aceptan un `period` opcional.
- **`HomeComponent`:** `<app-month-selector>` en el `.page-header`. La suscripción pasa de `activeWallet$` a `combineLatest([activeWallet$, activePeriod$])` → `loadDashboardData(wallet, period)` acota la carita, el resumen "Del mes" y las dos barras por categoría al mes elegido. `currentMonthLabel` (fijo al mes actual) se reemplaza por el getter `periodLabel` (nombre del mes del período). El toggle del bloque Resumen pasa de "Este mes / Histórico" a "Del mes / Histórico".
- **`TransactionListComponent`:** `<app-month-selector>` en el header + un botón toggle "Solo este mes / Todos los meses" (`showAllMonths`). `loadTransactions` define la ventana de fechas con esta prioridad: (1) rango manual del panel de filtros si el usuario puso alguno; (2) el mes del período activo (por defecto); (3) sin límite si activó "Todos los meses". El último día del mes se calcula con `new Date(year, month, 0)`. La suscripción también pasa a `combineLatest([activeWallet$, activePeriod$])`, recargando `loadFilterOptions` solo cuando cambia la wallet.
- **Regla de diseño (pedido explícito del usuario):** el número de cabecera del mes (Ingresos / Gastos / Balance) es **solo** las transacciones de ese mes — arranca en cero, nunca arrastra un saldo acumulado hacia adentro. El remanente / saldo ahorrado va como concepto aparte (Paso 53).

### Paso 53: Ahorro / Remanente como Concepto Aparte (no como ingreso falso)

- **Problema:** para arrastrar lo que sobraba de un mes al siguiente, el usuario cargaba a mano una transacción `INCOME` llamada "Saldo mes anterior". Eso inflaba `totalIncome`, hacía bajar el `percentageSpent` (la carita mentía, se veía mejor de lo real) y ensuciaba el gráfico de ingresos por subcategoría. El remanente no es un ingreso del mes: es plata que ya tenías.
- **Modelo — `Wallet.saldoInicial Float @default(0)`** (migración `add_wallet_saldo_inicial`): lo que ya tenías ahorrado antes de empezar a registrar en la app. Es el punto de partida del saldo acumulado; no es una transacción y no afecta ningún total mensual.
- **Backend:**
  - **`PATCH /wallets/:id`** (`UpdateWalletDto`: `name?`, `saldoInicial?` con `@Min(0)`). `WalletService.updateWallet` exige rol `OWNER` vía `permissions.checkWalletMembership(userId, walletId, true)` — **primer uso real del parámetro `ownerRequired`**, que existía sin llamadores desde el Paso 7/35. `getMyWallets` ahora también devuelve `saldoInicial`. `JwtStrategy` ya trae `memberships.wallet` completo, así que `saldoInicial` llega solo a `GET /users/me` y de ahí a `WalletContextService`.
  - **`GET /dashboard/savings?walletId=&year=&month=`** → `{ saldoInicial, remanenteEntrante, ahorroDelMes, saldoAcumulado }`, con:
    - `ahorroDelMes` = ingresos − gastos **del mes** (puede ser negativo)
    - `remanenteEntrante` = `saldoInicial` + (ingresos − gastos de **todo lo anterior** al mes, vía `date: { lt: inicioDelMes }`)
    - `saldoAcumulado` = `remanenteEntrante + ahorroDelMes`
  - Reutiliza el helper `monthRange` del Paso 52; cinco `aggregate` en paralelo (`Promise.all`).
- **Frontend:**
  - `WalletService.updateWallet(id, { name?, saldoInicial? })`. `Wallet` (tipo) gana `saldoInicial?: number` (opcional — respuestas viejas se tratan como 0).
  - **`WalletSettingsDialogComponent`** (`shared/components/`, nuevo): dos campos (nombre + "Saldo inicial / ahorro previo"), mismo patrón de diálogo chico que `ContributeDialogComponent`. Se abre desde un ícono de engranaje en cada fila del `mat-menu` del selector de wallet, visible solo para el `OWNER`. Al guardar → `walletContext.loadUserWallets()` + `loadMyWallets()` + `NotificationService.success`.
  - **Card "Ahorro" en el Home** (sección propia entre la carita y el Resumen): tres filas — "Remanente al iniciar {mes}", "Ahorro de {mes}" (verde si ≥ 0, rojo si < 0, con signo), y separador + "Saldo acumulado" destacado en el verde de marca. Se pide con `getSavings(walletId, period)` y sigue el mes del navegador (Paso 52).
  - La carita (`buildSpendingMood` / `percentageSpent`) **no cambia** — vuelve a reflejar la realidad sola en cuanto se borra el ingreso falso.
- **Acción pendiente del usuario (dato en producción):** borrar la transacción "Saldo mes anterior" cargada a mano y poner ese monto en "Saldo inicial" desde el nuevo diálogo. Es una sola transacción, no amerita script de migración.

### Paso 54: Acciones en Lote sobre Transacciones (Copiar / Mover a otra fecha)

- **Objetivo:** al reemplazar la planilla Excel, todos los meses se repiten las mismas cuentas fijas (arriendo, suscripciones, etc.). Recargarlas a mano una por una es tedioso. El caso principal es **copiar** un lote del mes pasado al mes nuevo; el secundario es **mover** (corregir la fecha de varias de una vez). Al terminar, la vista salta al mes destino para revisar.
- **Backend:**
  - **`PATCH /transactions/bulk-move`** — `BulkMoveTransactionsDto` (`walletId`, `transactionIds: uuid[]` con `@ArrayNotEmpty`, `date`). `bulkMove` verifica membresía una vez y hace un único `updateMany({ where: { id: { in: ids }, walletId }, data: { date } })` — el `walletId` en el `where` garantiza no tocar transacciones de otra wallet aunque venga un id ajeno. Devuelve `{ count }`.
  - **`POST /transactions/bulk-copy`** — `BulkCopyTransactionsDto` (mismo shape). `bulkCopy` trae las originales (filtradas por `walletId`), y hace un `createMany` con copias que llevan `amount`/`type`/`description`/`subcategoryId` iguales, `date` = la fecha elegida, y `authorId` = quien copia. Las originales quedan intactas.
  - `bulk-move` se declara **antes** de `@Patch(':id')` para que la ruta literal gane sobre el parámetro; `bulk-copy` es `POST` y no colisiona.
- **Frontend — `TransactionListComponent`:**
  - `selectionMode` + `selectedIds: Set<string>`. Botón "Seleccionar / Salir de selección" en el header; al entrar, cada `mat-list-item` muestra un `mat-checkbox` (en lugar del ícono de tipo) y toda la fila es clickeable. El menú `more_vert` se oculta en ese modo.
  - Barra de acción (`.selection-bar`) sobre la lista: "N seleccionadas" + **"Copiar a un mes"** (primario) + **"Mover"** (secundario).
  - **`BulkTransactionsDialogComponent`** (`transactions/components/bulk-transactions-dialog/`, nuevo): un solo diálogo con `data: { count, mode: 'move' | 'copy' }` — título, texto de ayuda y label del botón se adaptan al modo. Datepicker con atajo "1 del mes que viene". Devuelve un `Date`.
  - `openBulkDialog(mode)` elige `bulkCopy` o `bulkMove` según el modo; en el `next` hace `periodContext.setPeriod(añoDestino, mesDestino)` (el `combineLatest` del Paso 52 recarga la lista solo), limpia la selección y muestra `NotificationService.success`.
- **Sobre el ahorro (aclaración de comportamiento, no bug):** al **mover** un gasto de un mes anterior al mes que se está viendo, "Remanente al iniciar {mes}" sube y "Ahorro de {mes}" baja en el mismo monto — el "Saldo acumulado" no cambia, porque esa plata salió del bolsillo igual. Al **borrar** un gasto, el acumulado sube (esa plata no se gastó). Ambos son correctos; la card de Ahorro (Paso 53) se mantiene con las tres líneas.

### Paso 55: Ajuste de Layout Mobile en la Lista de Transacciones

- **Problema:** al acumularse en la cabecera el navegador de meses (Paso 52), los toggles "Solo este mes" / "Filtros" / "Seleccionar" y el botón de alta, en mobile la cabecera pasaba a ocupar 3–4 filas y empujaba la lista fuera de la pantalla. Además el panel de filtros a veces aparecía abierto en mobile.
- **Cambios (`TransactionListComponent`):**
  - `.header-content` en **columna** en mobile: el `<h1>` arriba, y debajo una fila `.header-toolbar` con el selector de mes a la izquierda y los botones a la derecha. En desktop (`@media min-width: 768px`) vuelve a una sola fila.
  - Los tres toggles usan `.toolbar-btn`: en mobile se les oculta el texto (`.toolbar-btn__label { display: none }`) y quedan solo ícono + `matTooltip`; en desktop muestran el label.
  - **El panel de filtros arranca cerrado siempre** (`showFilters = false` en vez de `true`). `BreakpointObserver` solo lo abre en desktop al entrar. Antes arrancaba abierto y dependía de que el observer lo cerrara a tiempo — en mobile eso fallaba de manera intermitente.
  - Filas de transacción más compactas en mobile (alto 72→64px, ícono 40→34px, tipografía menor) y `padding-bottom` en `.list-container` para que el FAB no tape la última.
  - De paso, `.filter-section` pasa de `background-color: white` fijo a `var(--mat-sys-surface-container-low, white)`, y el `mat-form-field` del panel usa `flex: 1 1 180px` para acomodarse mejor.
  - `MonthSelectorComponent`: en `@media (max-width: 600px)` el label se achica (`min-width` 8rem→6.5rem, fuente 0.9rem) para caber junto a los botones.

### Paso 56: Sistema de Tema Centralizado + Cambio a Azul Marino

- **Objetivo:** la tester principal (la esposa del usuario) marcó que "verde en todos lados" hace que nada resalte. Se pasa a una identidad **azul marino + dorado apagado**, y se centraliza *toda* la paleta en un solo lugar para poder cambiarla de una.
- **Infra del tema (`src/styles/`, nueva):**
  - **`_theme-colors.scss`** — rampas tonales M3 generadas con `ng generate @angular/material:m3-theme --primary-color="#243B53" --tertiary-color="#B08D57"`. **No se edita a mano**: para cambiar navy/dorado se regenera el schematic.
  - **`_tokens.scss`** (a mano) — **la paleta del proyecto**. (a) Fija `--mat-sys-primary: #243b53` / `--mat-sys-on-primary: #fff` y `--mat-sys-inverse-surface`/`-on-surface` a navy profundo (M3 mapea el seed a un tono más claro; acá se deja el exacto elegido; el override en `:root` gana por especificidad al `html` de `mat.theme`). (b) Define los `--app-*`: `--app-accent` (`#b08d57` dorado), `--app-income`/`--app-income-surface`, `--app-expense`/`--app-expense-surface`, y alias `--app-text-strong`/`--app-text-muted`.
  - **`styles.scss`** — `@use` de `_theme-colors` y `_tokens`; `mat.theme(...)` con las paletas de marca. Misma API de un solo mixin del Paso 10.
- **Migración de colores hardcodeados:** se sacaron todos los literales de los ~9 SCSS de componentes (`grep '#4caf50|#2e7d32|#c62828|#f44336|#757575|#212121'` → 0 resultados). Acento de chrome `#4caf50` → `var(--app-accent)`; ingreso/gasto → `var(--app-income*|--app-expense*)`; grises de texto → alias `--app-text-*`. **Ingreso verde / gasto rojo se mantienen** (convención) — el verde solo se sacó de la decoración. Únicas excepciones documentadas: `STATUS_COLORS` y `CATEGORY_COLORS` en `home.component.ts` (la skill de dataviz manda que status y categóricos no sigan la marca).
- **Chrome ahora navy:** toolbar y sidenav ya consumían `--mat-sys-primary` / `--mat-sys-inverse-surface` → cambian solos. `active-link` del sidenav y los íconos de título de sección (`Home`, `Transacciones`, …) pasan a `var(--app-accent)` (dorado).
- **Íconos del toolbar:**
  - **Hamburguesa invisible (bug del tester):** los `mat-icon-button` traen su propio token de color de ícono que sobre el fondo navy quedaba gris oscuro. Se fuerza `mat-toolbar .mat-mdc-icon-button { --mdc-icon-button-icon-color: var(--mat-sys-on-primary); color: …on-primary }`.
  - **Billetera:** el glyph `account_balance_wallet` (pintado café `#3e2723`) se reemplaza por un SVG propio (`public/icons/wallet.svg` — billetera con tarjeta asomando y broche recortado), registrado en `AppComponent` con `MatIconRegistry.addSvgIcon('wallet', …)`. En el template: `<mat-icon svgIcon="wallet">`. Hereda el blanco del toolbar.
- **Login/registro:** los títulos quedan navy solos (usan `--mat-sys-primary`). El banner `.hero-banner` se probó con degradado navy→dorado pero le quitaba seriedad — quedó **azul marino sólido** (`background: var(--mat-sys-primary)`).
- **Ajustes finos del mismo paso:** el selector de wallet (`mat-button`) pintaba su texto/ícono con el token `--mdc-text-button-*` (navy) sobre el toolbar navy → se forzó a `var(--mat-sys-on-primary)`. La card "Balance" del Home usa el ícono SVG `wallet`. En el Home se reordenó: carita → **Resumen** → **Ahorro** → gráficos por categoría (antes Ahorro iba antes que Resumen).
- **Dark mode:** fuera de alcance, pero el `_tokens.scss` deja el terreno listo.

### Paso 57: Assets PWA en Azul Marino

- Los 8 PNG + `favicon.ico` (antes chanchito con degradado verde→violeta) se regeneran con **`scripts/generate-pwa-icons.mjs`** (nuevo, commiteado — repetible): billetera blanca sobre un degradado 135° `#243B53 → #B08D57` (navy dominante, remate dorado en la esquina), glyph al ~54% para la safe zone maskable. Necesita `sharp` (nueva dep de desarrollo).
- `public/manifest.webmanifest` `theme_color` y `src/index.html` `<meta name="theme-color">`: `#026e00` → `#243B53`. `background_color` se mantiene.
- Nota: el ícono de la app instalada pasa a ser una **billetera** (no el chanchito). La marca dentro de la app (sidenav/login, ícono `savings`) no se tocó — se unifica en el Paso 58.

### Paso 58: Nuevo Mark de Marca (línea de tendencia)

- **Objetivo:** el chanchito (`savings`) se sentía juguetón para la identidad seria en azul marino. Se reemplaza por un mark de **línea de tendencia ascendente con flecha** — el símbolo estándar de app financiera, y distinto del ícono de billetera (que es "cartera activa", no la marca).
- **`public/icons/brand.svg`** (nuevo): trazo `stroke="currentColor"` (línea que sube + flecha + una base tenue). Registrado junto a `wallet` en `AppComponent` (`MatIconRegistry`, loop sobre `['brand', 'wallet']`).
- Los cuatro `<mat-icon>savings</mat-icon>` (header del sidenav, marca del toolbar, hero de login y de registro) pasan a `<mat-icon svgIcon="brand">`. Hereda el color del contexto: dorado en el sidenav (`.brand-icon`), blanco sobre el toolbar y el banner navy del login.
- **Íconos PWA:** `scripts/generate-pwa-icons.mjs` ahora dibuja el mark de tendencia (blanco) sobre el mismo degradado navy→dorado, en vez de la billetera. Se regeneraron los 8 PNG + favicon.

### Paso 59: Últimos Movimientos en el Home

- **Objetivo:** al abrir la app, lo primero que uno quiere es ver qué se movió. El Home era puro tablero (Paso 47); se agrega una **vista rápida de 5 movimientos** del mes activo, sin dejar de ser tablero (no es la lista completa — tiene un "Ver todas" que va a Transacciones).
- **Layout — 2 columnas en desktop:** la card de Ahorro quedaba angosta con mucho espacio muerto a la derecha. Ahora Ahorro y "Últimos movimientos" van lado a lado en un `.home-split` (`flex-wrap`, cada columna `flex: 1 1 340px`); en mobile se apilan solas. Reemplaza la sección suelta de Ahorro.
- **Backend:** `GetTransactionsFilterDto` gana `limit?` (validado como `@IsNumberString`, el `ValidationPipe` global no tiene `transform`). `TransactionService.getTransactionsByWallet` lo parsea, lo clampea a `[1, 100]` y lo pasa como `take` de Prisma. Sin `limit` → conducta previa (todas).
- **Frontend `HomeComponent`:** inyecta `TransactionService`; en `loadDashboardData` pide las transacciones del mes activo con `limit: 5` (ventana de fechas calculada igual que en la lista, `new Date(year, month, 0)` para el último día) y además hace `.slice(0, 5)` en el cliente por si el backend viejo ignora el `limit`. `RouterModule` en `imports` para el botón "Ver todas las transacciones" del `mat-card-actions` (→ `/dashboard/transactions`). Cada fila: badge circular tintado con la flecha ↑/↓ (verde ingreso / rojo gasto), descripción + `fecha · categoría`, monto con signo a la derecha. Estado vacío "Sin movimientos en {mes}".

### Paso 60: Deudas y Compromisos en Cuotas (Backend)

- **Objetivo:** compras en cuotas (tarjetas de casas comerciales) y créditos con pago periódico (ej. un préstamo familiar) se registraban hasta ahora como transacciones sueltas, sin ninguna forma de ver cuánto se llevaba pagado, cuánto faltaba o cuándo terminaría el compromiso — esa información solo existía en la cabeza del usuario.
- **Decisión de modelado — progreso calculado, nunca editado a mano:** se evaluó guardar un campo `cuotasPagadas`/`montoPagado` editable directamente en la deuda, pero se descartó: quedaría desincronizado de la realidad apenas alguien editara o borrara un pago sin acordarse de actualizarlo también ahí. En cambio, `Debt` es una entidad liviana (nombre, `totalAmount`, `totalInstallments`, `startDate`) y el progreso se **calcula siempre** sumando las `Transaction` vinculadas a ella — la misma filosofía que ya usa el Paso 53 para el saldo acumulado (nunca un número que se pueda desincronizar de las transacciones reales).
- **Vínculo opcional, no un flujo nuevo de registro:** `Transaction` gana `debtId String?` (`onDelete: SetNull` — borrar la deuda nunca borra el historial real de pagos, solo lo desvincula). Un pago de deuda sigue siendo una transacción común y corriente, con su `subcategoryId` de siempre (ej. Crédito → Cuota Falabella) y sumando igual al gasto del mes; lo único nuevo es poder marcarla "esto es un pago de la deuda X" al crearla o editarla.
- **Cuotas pagadas ≠ monto pagado — la distinción que pide el caso real de un préstamo familiar:** un crédito de casa comercial se paga siempre por el mismo monto exacto, pero un préstamo entre familiares a veces se abona menos de lo pactado ese mes. Si el progreso se midiera por monto, un pago parcial no calzaría con ninguna cuota. Por eso:
  - **`paidInstallments`** = `initialPaidInstallments` (declaradas al crear, ver abajo) + **cantidad** de pagos vinculados — no importa el monto de cada uno, cada pago vinculado cuenta como "la cuota de ese mes".
  - **`paidAmount`** = `initialPaidAmount` + **suma real** de esos pagos — así el `remainingAmount` (`totalAmount − paidAmount`) siempre refleja la plata exacta que falta, sin importar si algún mes se pagó de menos.
  - Si un mes no se paga nada, no pasa nada especial: no hay penalización ni alerta — el saldo pendiente simplemente baja más lento y la fecha estimada de término se corre sola (ver abajo), tal como pasaría en la vida real.
- **Cargar una deuda ya en curso:** `initialPaidInstallments`/`initialPaidAmount` (ambos `@default(0)`) permiten crear la deuda partiendo a mitad de camino (ej. "vamos en la cuota 4 de 8") sin tener que reconstruir como transacciones todo lo que ya se pagó antes de empezar a trackearla en FinTrack.
- **Fecha estimada de término, sin guardar una fecha fija:** se recalcula en cada lectura a partir de la fecha del pago vinculado más reciente (o `startDate` si todavía no hay ninguno) + los `remainingInstallments` que quedan. Si un mes se atrasa el pago, el ancla no avanza y la próxima vez que se calcule la fecha estimada simplemente aparece más lejos — no hace falta ninguna lógica de alerta de atraso aparte de esto.
- **`DebtService.withProgress`** es el único lugar donde vive este cálculo (cuotas/monto pagado, restante, %, `isFinished`, `estimatedEndDate`); `create/get/update` siempre pasan por ahí antes de devolver una deuda, para que la API nunca entregue una deuda "en crudo" sin su progreso.
- **`TransactionService`** valida `debtId` con el mismo patrón que ya usa para `subcategoryId` (`assertDebtBelongsToWallet`, `ForbiddenException` si la deuda es de otra wallet). En `update`, `debtId: null` desvincula el pago explícitamente sin borrar la transacción.
- **Alcance de este paso — solo backend:** `DebtModule`/`DebtService`/`DebtController` (`POST/GET/PATCH/DELETE /debts`, mismo patrón de permisos que `SavingsGoalModule`) y el campo `debtId` en `Transaction`. Falta la UI (formulario de deuda, selector de deuda en el formulario de transacción, tarjeta de progreso) — próximo paso. Migración `add_debt_model`. Verificado manualmente contra la wallet demo: deuda cargada a mitad de camino, pago completo, pago parcial de un préstamo flexible, y desvinculación de un pago — los cuatro casos calculan el progreso como se describe arriba.

### Paso 61: Deudas y Compromisos en Cuotas (Frontend)

- **`DebtService`** (`debts/services/`, nuevo) — mismo patrón que `SavingsGoalService`: la interfaz `Debt` incluye los campos de progreso (`paidInstallments`, `paidAmount`, `remainingAmount`, `percentage`, `isFinished`, `estimatedEndDate`) tal cual los devuelve el backend; el front nunca los recalcula, solo los muestra.
- **`DebtFormDialogComponent`** (`shared/components/debt-form-dialog/`) — mismo patrón de diálogo que `SavingsGoalFormDialogComponent`. Diferencia clave: el checkbox "Ya la venimos pagando" solo aparece **al crear** (`*ngIf="!isEditMode"`) y revela dos campos (`initialPaidInstallments`, `initialPaidAmount`) deshabilitados hasta marcarlo; al editar esos campos no se muestran ni se reenvían — el punto de partida de una deuda se declara una sola vez, no se reajusta después de creada.
- **`DebtsComponent`** (`dashboard/pages/debts/`, nuevo, ruta `/dashboard/debts`, ícono `credit_card` en el sidenav) — calco de `SavingsGoalsComponent` (misma suscripción a `activeWallet$`, misma barra de progreso `goal-bar-track`/`goal-bar-fill` renombrada a `debt-bar-*`). Cada card muestra "Cuota X de Y", el % y los montos con la misma barra, más "Termina aprox. {mes/año}" (`estimatedEndDate`) o una etiqueta "Pagada" si `isFinished`. Sin acción "Contribuir" (a diferencia de Metas de Ahorro): acá el progreso no se aporta directo, se gana vinculando pagos desde el formulario de transacción.
- **Vínculo desde `TransactionFormComponent`:** un `mat-select` opcional "Vincular a una deuda" (oculto si la wallet no tiene ninguna) al final del formulario, con una opción "Ninguna" (`[value]="null"`) para poder desvincular en edición. Cada opción de deuda muestra "(cuota N de M)" — usando `paidInstallments + 1`, la cuota que *este* pago representaría si se guarda — o "(pagada)" si `isFinished`. El componente carga `debts` con `DebtService.getDebtsByWallet` igual que ya carga `categories`; en modo edición, `debtId` se precarga desde `transactionToEdit.debtId`.
- **Tipos:** `Transaction`, `CreateTransactionDto` y `UpdateTransactionDto` (`transaction.types.ts`) ganan `debtId?: string | null` — mismo campo opcional/nulleable que ya acepta el backend.
- **Sin tests automatizados de componente:** el proyecto no tiene specs de componente más allá del `app.component.spec.ts` por defecto del CLI (y ese ya viene desactualizado desde el Paso 46, sin relación con este cambio) — se verificó con `tsc --noEmit` y `ng build` limpios, siguiendo la convención real del proyecto de probar manualmente contra la app corriendo.

### Paso 62: Página "Historial" (tabla anual mes a mes)

- **Objetivo:** el navegador de meses (Paso 52) permite ver un mes a la vez, pero no comparar el año completo de un vistazo — justo lo que hacía la planilla Excel que FinTrack reemplaza: una fila por mes con ingresos, gastos, lo que se ahorró y cómo va evolucionando el saldo.
- **Backend — `GET /dashboard/yearly-breakdown?walletId=&year=`:** devuelve los 12 meses del año (`month`, `income`, `expense`, `ahorroDelMes`, `saldoAcumulado`; 0 en los meses sin movimientos), más `remanenteInicial` (saldo con que se entra a enero) y `firstYear` (año del primer movimiento de la wallet, `null` si no hay ninguno). `year` es opcional (por defecto el año en curso), mismo `ParseIntPipe({ optional: true })` que el resto de los endpoints del dashboard.
- **El saldo acumulado se calcula en el backend, no en el front:** se evaluó que el front arrastrara el acumulado mes a mes partiendo de `/dashboard/savings` de enero, pero eso duplicaba en el cliente la regla de ahorro del Paso 53 (saldoInicial + todo lo anterior, y desde ahí cada mes suma su ahorro) y obligaba a una segunda llamada. `getYearlyBreakdown` aplica exactamente la misma regla que `getSavings`, así ambos endpoints siempre cuadran (el saldo acumulado de un mes en el Historial es idéntico al de la card de Ahorro del Home para ese mes).
- **Agrupación por mes en memoria:** Prisma no tiene `groupBy` sobre una parte de una fecha (mes de `date`). En vez de bajar a SQL crudo (`date_trunc`), se traen las transacciones del año con un `select` mínimo (`amount`, `type`, `date`) y se suman por `getUTCMonth()` — con el volumen de una cartera personal es trivial, y se mantiene todo tipado con el cliente de Prisma. El mes se lee en UTC por la misma razón que el Paso 51 (`date` es `@db.Date`, medianoche UTC).
- **Frontend — `HistorialComponent`** (`dashboard/pages/historial/`, ruta `/dashboard/historial`, ícono `calendar_month` en el sidenav justo debajo de Transacciones por ser una vista del mismo dato): mismo patrón de suscripción a `activeWallet$` que el resto de las páginas wallet-scoped. Tabla **Mes | Ingresos | Gastos | Ahorro del mes | Saldo acumulado** + fila de totales del año.
  - **Selector de año `‹ 2026 ›`** acotado a `[firstYear, año actual]`; arranca en el año del período activo de `PeriodContextService`. Si al cambiar de wallet el año quedó antes del primer movimiento de la nueva wallet, salta solo a `firstYear`.
  - **Meses futuros con "—" en vez de $0:** un $0 en noviembre se leería como "ese mes no se gastó nada"; un guion dice "todavía no llega". Esas filas no son clickeables.
  - **Fila clickeable → Home en ese mes:** `periodContext.setPeriod(año, mes)` + `router.navigate(['/dashboard/home'])` — el Historial funciona como índice para saltar al detalle de cualquier mes. El mes activo se marca con fondo y un borde dorado (`--app-accent`).
  - **Tabla HTML simple, no `mat-table`:** no hay ordenamiento, paginación ni filtros que justifiquen `MatTableDataSource`; una `<table>` con `font-variant-numeric: tabular-nums` alinea mejor los montos. En mobile la tabla (`min-width: 560px`) hace scroll horizontal dentro de la card (`.table-scroll`), sin desbordar la página.

### Paso 63: Cambio y Recuperación de Contraseña (Backend)

- **Problema:** no existía ninguna forma de cambiar la contraseña ni de recuperarla si se olvidaba — la única salida era editar la BD a mano. Se cubren los dos casos: **cambiarla con sesión iniciada** (sé mi contraseña actual) y **"¿Olvidaste tu contraseña?"** (no la sé, pruebo que soy dueño del email).
- **Mecanismo de recuperación — link con token de un solo uso por email:**
  - *Descartado:* código numérico de 6 dígitos — obliga a limitar intentos por usuario (un código corto se adivina por fuerza bruta) y agrega una pantalla más. Un token de 32 bytes aleatorios no se puede adivinar, así que no necesita ese control.
  - *Descartado:* que un administrador la resetee a mano — no escala a nadie fuera de la familia y no resuelve el caso de uso real.
  - **Elegido:** `POST /auth/forgot-password` genera `randomBytes(32)` y manda `{FRONTEND_URL}/auth/reset-password?token=…`; `POST /auth/reset-password` lo canjea por la contraseña nueva. Vence a los **30 minutos** y vale **una sola vez**.
- **Modelo — `PasswordResetToken` como tabla aparte**, no columnas `resetToken`/`resetExpires` en `User`: deja registrar `usedAt`, se borra en cascada con el usuario y no ensucia `User` con estado temporal. En la BD se guarda **solo el hash SHA-256** del token (`tokenHash @unique`); el valor real existe únicamente en el link del email. SHA-256 y no bcrypt porque el token ya tiene 256 bits de entropía — bcrypt protege secretos débiles (contraseñas) y además impediría buscar por hash. Pedir un link nuevo borra los anteriores: siempre vale solo el último email.
- **No revelar qué emails tienen cuenta:** `forgot-password` responde siempre el mismo 200 exista o no el email, y el envío corre en segundo plano (si se esperara al email, el tiempo de respuesta delataría los emails registrados). Un error de envío se registra en el log, no se le devuelve al cliente.
- **Abuso del endpoint público:** cooldown de 60 s por usuario entre emails (si hay un token creado hace menos, no se manda otro). *Descartado por ahora:* `@nestjs/throttler` (límite por IP) — dependencia y configuración global para un solo endpoint de una app de uso familiar; queda como mejora si la app se abre a más usuarios.
- **Canje atómico del token:** dentro de un `$transaction` interactivo se marca `usedAt` con `updateMany({ where: { id, usedAt: null } })` y se verifica `count === 1` antes de cambiar la contraseña — dos envíos simultáneos del mismo link no pueden restablecerla dos veces.
- **Cerrar sesiones abiertas al cambiar la contraseña:** el JWT es stateless y sin refresh token (Paso 3), así que un token robado seguiría sirviendo hasta 60 min después del cambio.
  - *Descartado:* lista negra de tokens en BD/Redis — infraestructura nueva para resolver lo mismo.
  - **Elegido:** `User.passwordChangedAt DateTime?`; `JwtStrategy`, que ya consulta el usuario en cada request, rechaza todo token con `iat` anterior a esa fecha. Costo cero de queries extra.
- **Cambio con sesión iniciada — `PATCH /auth/password`** (`currentPassword`, `newPassword`, guard JWT a nivel de método; el resto de `AuthController` sigue público):
  - Vive en `AuthService` y no en `UserModule` porque reutiliza `signToken` y el hasheo con bcrypt que ya están ahí.
  - Como el propio cambio invalida el token con que se hizo la petición, **devuelve un `access_token` nuevo** para que el dispositivo actual siga dentro. La comparación de `iat` es por segundo (`iat < floor(passwordChangedAt / 1000)`), así el token emitido en el mismo segundo del cambio es válido.
  - Contraseña actual incorrecta → **400, no 401**: el interceptor del frontend (Paso 40) trata todo 401 como sesión vencida y cerraría la sesión.
  - El restablecimiento por email **no** inicia sesión automáticamente, por el mismo criterio que el registro (Paso 26): cada flujo hace una sola cosa y después se entra por el login.
- **Envío de emails — `MailService` (`src/mail/`) sobre la API HTTP de Brevo con `fetch` nativo:**
  - *Descartado:* SMTP (Gmail + nodemailer) — el plan gratuito de Render bloquea los puertos SMTP de salida.
  - *Descartado:* Resend — sin un dominio propio verificado solo envía al email del dueño de la cuenta.
  - **Elegido:** Brevo permite verificar un remitente individual sin dominio propio, tiene plan gratuito de 300 emails/día y se usa por HTTP, sin dependencia nueva. Queda encapsulado en `MailService.send()`: cambiar de proveedor toca un solo archivo.
  - Sin `BREVO_API_KEY`/`MAIL_FROM` el email no se envía y su contenido (con el link) se escribe en el log — permite probar el flujo completo en local sin cuenta. El nombre del usuario se escapa antes de insertarlo en el HTML.
- **Migración** `add_password_reset` (columna `User.passwordChangedAt` + tabla `PasswordResetToken`). Nuevas variables documentadas en `.env.example`: `BREVO_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME`, y `FRONTEND_URL` (ya existía para CORS, ahora también arma el link).
- **Alcance — solo backend.** Las pantallas (link en el login, página de restablecimiento, cambio de contraseña desde el menú de usuario) van en el paso siguiente.

### Paso 64: Cambio y Recuperación de Contraseña (Frontend)

- **Rutas nuevas en `AUTH_ROUTES`** (públicas, junto a login y registro): `/auth/forgot-password` y `/auth/reset-password`, destino del link del email (`?token=…`). `AuthService` gana `forgotPassword`, `resetPassword` y `changePassword`; este último guarda en `localStorage` el `access_token` nuevo que devuelve el backend, igual que `login`, porque el cambio invalida el token con que se hizo la petición (Paso 63).
- **`ForgotPasswordComponent`:** un campo de email; al enviar, la misma card pasa a un estado de confirmación ("si *email* tiene cuenta, te llegará un link…"). La confirmación se muestra **dentro de la card y no en un diálogo de éxito** como el resto de la app: un "¡Listo!" afirmaría que el email existe, que es justo lo que el backend evita revelar; un texto condicional en la página dice la verdad en ambos casos.
- **`ResetPasswordComponent`:** lee el token de `queryParamMap` y pide contraseña nueva + confirmación. Dos estados:
  - **Link inválido** (no trae token, o el backend responde 400 porque venció o ya se usó): reemplaza el formulario por un mensaje y un botón "Pedir un link nuevo". Sin token se detecta antes de mostrar nada; vencido o usado solo se sabe al enviar — *descartado* validar el token al cargar la página, porque necesitaría un endpoint más solo para eso y el resultado puede cambiar entre la carga y el envío igual.
  - **Éxito:** se limpia el `access_token` local (si en ese navegador había una sesión abierta, ya no sirve) y se va al login con la contraseña nueva — sin iniciar sesión solo, mismo criterio que el registro (Paso 26).
- **Cambio con sesión iniciada — `ChangePasswordDialogComponent`** (`shared/components/`), abierto desde un ítem "Cambiar Contraseña" en el `sidenav-footer`, justo encima de "Cerrar Sesión":
  - *Ubicación descartada:* un menú de usuario en el toolbar — no existe (el saludo es solo texto) y crearlo para una sola opción no se justifica; el pie del sidenav ya agrupa las acciones de cuenta.
  - **El diálogo llama a la API él mismo**, a diferencia de los demás diálogos de formulario (que devuelven los datos y el que los abre hace la llamada, ej. `WalletSettingsDialogComponent`). Si la contraseña actual está mal, el error tiene que aparecer *dentro* del diálogo sin cerrarlo ni perder lo escrito; con el patrón habitual el diálogo ya estaría cerrado cuando llega el 400. Cierra con `true` solo si el cambio se guardó, y recién ahí el layout muestra el diálogo de éxito.
  - Los mensajes de error del backend (en inglés) se traducen en el diálogo según el caso: contraseña actual incorrecta, o nueva igual a la actual.
- **Validador `passwordMatchValidator`** (`shared/utils/`), compartido por la página de restablecimiento y el diálogo: validador de grupo que marca `passwordMismatch` en el control de confirmación, conservando sus otros errores, para que el `mat-error` aparezca bajo el campo que hay que corregir y no como error suelto del formulario.
- **Estilos:** las dos páginas nuevas reutilizan `login.component.scss` (misma card, banner y botones que login y registro) y comparten `auth/pages/auth-status.scss` para los mensajes de estado. *Descartado:* copiar el SCSS de la card una vez más — el registro ya es una copia del login, y una tercera y cuarta copia multiplicaría cualquier ajuste futuro de la card.
- **`public/_redirects` (Netlify, `/* /index.html 200`):** el link del email abre `/auth/reset-password` directo, a menudo en un navegador donde nunca se cargó la app. Sin esta regla Netlify busca ese archivo, no lo encuentra y responde 404 antes de que Angular llegue a enrutar. Hasta ahora no se notaba porque siempre se entraba por la raíz, y en las visitas siguientes el service worker de la PWA sirve `index.html` para cualquier ruta.

### Paso 65: Esquina Redondeada del Sidenav en Desktop

- **Problema:** con el menú lateral abierto en desktop aparecía una muesca clara en la esquina superior derecha del sidenav, justo donde se junta con el toolbar (y otra igual abajo). Es el redondeo que Material 3 aplica por defecto a las esquinas derechas del drawer (`--mat-sidenav-container-shape: corner-large`, 16px): deja ver el fondo claro del contenedor detrás de dos superficies navy.
- **Fix — sin redondeo solo en modo `side`:** `mat.sidenav-overrides((container-shape: 0))` dentro de `.sidenav.mat-drawer-side`. En mobile el sidenav usa modo `over` (Paso 37): flota sobre el contenido con sombra, y ahí el redondeo M3 sí corresponde al diseño, así que se mantiene. *Descartado:* `border-radius: 0 !important` en el sidenav — pisaría el estilo en ambos modos y saltaría la API de tokens que el proyecto ya usa para el resto del theming del menú (`mat.list-overrides`).

### Paso 66: Buscador de Transacciones

- **Problema:** para encontrar un gasto puntual ("¿cuándo pagamos el dentista?", "¿cuánto llevamos en cuotas?") había que ir mes por mes o armar filtros de categoría y fechas. Se agrega una búsqueda por texto libre en la lista de transacciones.
- **Dónde se filtra — en el backend, no en el cliente:**
  - *Descartado:* filtrar en el front la lista ya cargada — esa lista trae por defecto solo el mes activo (Paso 52), así que una búsqueda local no encontraría nada de otros meses, que es justo el caso de uso.
  - **Elegido:** `GetTransactionsFilterDto` gana `search?` (`@MaxLength(100)`) y se combina con los filtros existentes (tipo, categoría, rango de fechas) en el mismo `GET /transactions`.
- **Qué se busca:** la descripción **y** el nombre de la categoría y la subcategoría — "cuota" encuentra "Cuota TV Falabella" por descripción y "super" encuentra todo lo de la subcategoría "Supermercado", aunque la descripción diga "Compra grande mes".
- **Sin distinguir tildes:**
  - *Descartado:* `contains` con `mode: 'insensitive'` de Prisma — ignora mayúsculas pero no tildes (Postgres `ILIKE`), así que "credito" no encontraría "Créditos". Desde el teclado del celular casi siempre se escribe sin tildes.
  - *Descartado:* la extensión `unaccent` de Postgres — requiere `CREATE EXTENSION` vía migración y que el proveedor la tenga habilitada, para resolver algo que una función nativa ya cubre.
  - **Elegido:** `TransactionService.findTransactionIdsMatching` hace un `$queryRaw` parametrizado que compara `lower(translate(campo, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')) LIKE patrón`; el término se normaliza igual en JS (`normalize('NFD')` + quitar diacríticos + minúsculas). La consulta cruda devuelve **solo ids**, que pasan como `id: { in: [...] }` al `findMany` de siempre: el resto de los filtros, el orden y el `include` siguen tipados en Prisma en vez de reescribirse en SQL. Los comodines de `LIKE` (`%`, `_`, `\`) se escapan para que se busquen literales.
- **Frontend — `TransactionListComponent`:**
  - Campo de búsqueda siempre visible bajo la cabecera (no dentro del panel de filtros, que arranca cerrado en mobile). Es un `FormControl` aparte de `filterForm`: necesita `debounceTime(300)` por escribirse letra a letra, y "Limpiar filtros" no debe borrar lo que se está buscando.
  - **Con texto, la búsqueda recorre todos los meses** — se agrega como cuarta condición a la prioridad de ventana de fechas del Paso 52 (un rango manual sigue mandando). El selector de mes se atenúa, igual que con "Todos los meses", para que se note que no está filtrando.
  - Resumen bajo el campo: "N resultados para *x*" + total de gastos e ingresos de los resultados — responde "¿cuánto llevamos en X?" sin sumar a mano. Se calcula en el cliente sobre la lista ya filtrada. Estado vacío propio ("Nada coincide con *x*") en vez del "¡Añade tu primera transacción!".
  - `type="text"` con `enterkeyhint="search"` y no `type="search"`: este último agrega el botón de borrar nativo del navegador junto al propio, quedando dos "X".

### Paso 67: Modo Oscuro

- **Objetivo:** un modo oscuro para usar la app de noche. El sistema de tema del Paso 56 (ningún componente hardcodea colores) es lo que hace posible el cambio sin tocar componente por componente.
- **Control — un botón sol/luna en el toolbar, junto al saludo:**
  - *Descartado:* un menú "Apariencia" en el sidenav con tres opciones (Automático / Claro / Oscuro) — tres clics y un menú escondido para alternar entre dos estados; además, en mobile el sidenav está cerrado por defecto.
  - **Elegido:** un `mat-icon-button` que muestra el modo actual (☀️ sol = claro, 🌙 luna = oscuro) y con un clic pasa al otro. "Automático" se conserva como **estado inicial**: mientras el usuario no toque el botón, la app sigue al dispositivo; al primer clic la elección queda fija.
- **Mecanismo — `light-dark()` + `color-scheme`, no un segundo tema:**
  - *Descartado:* una clase `.dark-theme` en `<html>` con un segundo `mat.theme(...)` (`theme-type: dark`) dentro — duplica todos los tokens `--mat-sys-*` en el CSS y obliga a repetir cada override de `_tokens.scss` bajo dos selectores.
  - **Elegido:** `mat.theme` pasa a `theme-type: color-scheme` (soportado desde Material 19): emite cada `--mat-sys-*` una sola vez como `light-dark(claro, oscuro)`, y el navegador resuelve cuál usar según la propiedad CSS `color-scheme` de `<html>`. Los tokens propios de `_tokens.scss` usan la misma función. Cambiar de modo es cambiar **una** propiedad; no se recarga ni recompila nada. Por defecto `color-scheme: light dark` (sigue al sistema).
- **El chrome navy se separa de `primary`:** en oscuro, M3 aclara `primary` al tono 80 (`#b1c9e6`) para que títulos y botones se lean sobre fondo oscuro. El toolbar y el banner de login/registro usaban `--mat-sys-primary` como **fondo**, y se habrían vuelto celeste claro. Se crea `--app-chrome` / `--app-on-chrome` (navy en ambos modos, un tono más profundo en oscuro) para esas superficies; `primary` queda libre para seguir a M3. El sidenav fija `--mat-sys-inverse-surface` en navy en los dos modos, por la misma razón (M3 la invertiría a gris claro).
- **Colores financieros y de gráficos:**
  - Ingreso/gasto pasan en oscuro a tonos más claros del mismo verde/rojo (`#66bb6a` / `#ef6b6b`) y sus superficies a tintes oscuros, para mantener el contraste del texto.
  - La paleta categórica del Home sale de `home.component.ts` a tokens `--app-cat-1…8` en `_tokens.scss`, con su variante oscura: los mismos 8 tonos en el mismo orden, ajustados a la superficie oscura (la violeta `#4a3aa7`, por ejemplo, no llega a 3:1 sobre oscuro y pasa a `#9085e9`). Validada con el script de la skill de dataviz contra las dos superficies oscuras reales de la app (`#1b1c1d` y `#121315`): banda de luminosidad, croma, separación para daltonismo y contraste ≥ 3:1, todas aprobadas. El componente solo fija el orden (`'var(--app-cat-1)'`, …).
  - Los colores de estado (`STATUS_COLORS`) **no cambian**: los cuatro superan 3:1 en ambas superficies, y las superficies tintadas de la carita ya usan `color-mix(..., var(--mat-sys-surface))`, que sigue al modo solo.
- **`ThemeService`** (`core/services/`): modo `system | light | dark` en `localStorage['theme_mode']` (lecturas/escrituras en `try/catch`, cae a `system`). `isDark$` resuelve el modo efectivo (incluido `system` contra `prefers-color-scheme`) para el ícono del botón, y `toggle()` fija el contrario del que se ve. Además fija `document.documentElement.style.colorScheme` y actualiza el `<meta name="theme-color">` (la barra del navegador en mobile) al navy del modo efectivo, escuchando `prefers-color-scheme` para el caso Automático. Se instancia en `AppComponent` para que también aplique en login y registro.
- **Sin destello claro al abrir:** un script inline en `index.html` lee la preferencia y fija `color-scheme` **antes** de que cargue Angular. Sin él, quien eligió "Oscuro" vería la app en claro durante la carga del bundle.

### Paso 68: "Mi cuenta" — Nombre y Cambio de Email Verificado (Backend)

- **Problema:** el nombre y el email se fijaban al registrarse y no se podían cambiar nunca. El email importa más de lo que parece: es con lo que se entra y adonde llega la recuperación de contraseña (Paso 63), así que una cuenta registrada con un email inventado o con un error de tipeo queda sin forma de recuperarse.
- **Alcance — cada usuario edita sus propios datos; sin panel de administración:** *descartado* un "mantenedor de usuarios" donde alguien edita las cuentas de otros — en FinTrack cada persona se registra sola y ahora también recupera su contraseña sola, así que un rol de administrador no tendría nada que hacer y agregaría un nivel de permisos que no existe en el modelo (los roles OWNER/MEMBER son por wallet, no globales).
- **Nombre — `PATCH /users/me`** (`UpdateProfileDto`: `name`, 1–60 caracteres). `UserController` gana por primera vez un `UserService` (antes solo devolvía `req.user`). Solo acepta `name`: el `ValidationPipe` con `whitelist` descarta cualquier otro campo, así que no se puede colar un `email` por esta ruta. El recorte de espacios se hace en el DTO (`@Transform`, para que "   " no valide) **y** en el servicio, porque el pipe global no usa `transform: true` (Paso 59) y el controlador recibe el valor original.
- **Email — en dos pasos, con verificación del email nuevo:**
  - *Descartado:* cambiarlo directo con la contraseña actual — un error de tipeo dejaría la cuenta con un correo al que nadie llega, y con eso sin recuperación de contraseña posible.
  - **Elegido:** `POST /auth/email-change` (con sesión; `newEmail` + `currentPassword`) **no toca la cuenta**: guarda un token y manda un link al email **nuevo**. `POST /auth/confirm-email` (público: el link puede abrirse en otro navegador o en el celular) aplica el cambio. Hasta confirmar, la cuenta sigue con el email anterior.
  - **Contraseña actual obligatoria** aunque haya sesión: un celular desbloqueado no alcanza para cambiar con qué se entra a la cuenta. Incorrecta → 400 (no 401, mismo motivo que en el Paso 63).
  - **Modelo `EmailChangeToken`** (tabla aparte, mismo patrón que `PasswordResetToken`: solo el hash SHA-256, un solo uso con canje atómico `updateMany … usedAt: null`). *Descartado:* generalizar ambas tablas en un `UserToken` con un campo `type` — este token necesita además el `newEmail` pendiente, y fusionarlas obligaba a migrar y retocar el flujo de contraseña que ya está en producción por una ganancia solo estética. Pedir un cambio nuevo borra el token anterior: vale solo el último link. Vigencia de **24 h** (vs. 30 min del restablecimiento): el pedido ya exigió la contraseña, y el link llega a un correo que quizás no se revisa al tiro.
  - **Unicidad sin distinguir mayúsculas:** el índice único de `User.email` distingue "Marco@x.cl" de "marco@x.cl", pero son el mismo buzón. `isEmailTaken` compara con `mode: 'insensitive'` al pedir y **otra vez al confirmar** (otra cuenta pudo registrarse con ese email en el intervalo); el `P2002` del `update` queda como última red → 409. Revelar que un email ya tiene cuenta es aceptable acá: hace falta sesión y contraseña para preguntar, y el registro ya lo revela.
  - **Aviso al email anterior** tras confirmar ("el email de tu cuenta ahora es…"): si el cambio no lo hizo el dueño, es la única pista que le queda. Va en segundo plano porque el cambio ya se aplicó; en cambio el email de confirmación **sí se espera**: el usuario está en pantalla esperando el link, y si Brevo falla responde 503 para que la UI lo diga (a diferencia de `forgot-password`, acá no hay riesgo de revelar emails por el tiempo de respuesta).
  - Las sesiones abiertas **no** se cierran al cambiar el email: `JwtStrategy` busca al usuario por `sub` (id), no por email, y el cambio no compromete la contraseña.
- **Emails con un solo diseño:** `AuthService.emailLayout()` arma el HTML de los tres emails de cuenta (restablecer contraseña, confirmar email nuevo, aviso de cambio); el de restablecimiento del Paso 63 deja de tener su copia propia del HTML.
- **Migración** `add_email_change_token`. **Alcance — solo backend**; la página "Mi cuenta" y la de confirmación del link van en el paso siguiente.

### Paso 69: "Mi cuenta" (Frontend)

- **Un solo lugar para todo lo de la cuenta:** ítem **"Mi cuenta"** en el pie del sidenav (ruta `/dashboard/account`, ícono `manage_accounts`), que reemplaza al "Cambiar Contraseña" suelto del Paso 64. El pie queda con solo dos acciones de cuenta: Mi cuenta y Cerrar sesión. El botón sol/luna del modo oscuro (Paso 67) se queda en el toolbar: es una preferencia de uso frecuente, no un dato de la cuenta. El estilo de ítem activo (`.active-link`) se extiende al pie, que antes no lo necesitaba porque solo tenía acciones, no rutas.
- **`AccountComponent`** (`dashboard/pages/account/`) — tres cards:
  - **Datos personales:** campo nombre + Guardar (deshabilitado si no cambió). Al guardar, `WalletContextService.patchCurrentUser({ name })` actualiza el saludo del toolbar en el acto. *Descartado:* refrescar con `loadUserWallets()` — vuelve a pedir `/users/me` y además **reasigna la wallet activa a la primera**, lo que sacaría al usuario de la wallet compartida en la que estaba.
  - **Email:** muestra el actual y un botón "Cambiar email" que despliega el formulario (email nuevo + contraseña actual). Tras enviarlo, un recuadro dice a qué email se mandó el link y que **hasta confirmarlo se sigue entrando con el anterior** — el cambio en dos pasos del Paso 68 tiene que verse en la UI, o el usuario creería que ya cambió. Los errores (contraseña incorrecta, email de otra cuenta, falla de envío 503) se traducen del código/mensaje del backend y se muestran dentro de la card, sin cerrar el formulario.
  - **Seguridad:** "Cambiar contraseña" abre el mismo `ChangePasswordDialogComponent` del Paso 64; solo cambió desde dónde se abre.
  - La página pide sus propios datos a `GET /users/me` en vez de leer el usuario del contexto, para funcionar también al entrar directo a la URL.
- **`ConfirmEmailComponent`** (`/auth/confirm-email?token=…`, destino del link del email; misma card que login y restablecimiento):
  - **Confirma con un clic, no al cargar.** *Descartado:* llamar a `confirm-email` apenas abre la página — algunos servicios de correo y antivirus abren por su cuenta los links de los emails para inspeccionarlos, y aplicarían el cambio sin que la persona lo vea. Con el botón, solo un humano en la página lo confirma.
  - Estados: listo para confirmar, confirmado (con "Volver a Mi cuenta" si hay sesión en ese navegador, o "Iniciar sesión" si no), link inválido/vencido (400) y email tomado por otra cuenta entre el pedido y la confirmación (409).
- Botón de confirmar con `mat-flat-button`: en Material 3 `mat-raised-button` ignora `color="primary"` y sale con fondo de superficie, no navy.

### Paso 70: La app quedaba "Cargando…" al recargar (F5) dentro del dashboard

- **Problema:** al recargar la página estando en cualquier ruta del dashboard, desaparecían el saludo y el selector de wallet, y todas las páginas quedaban en "Cargando…" sin fin. Pasaba desde el Paso 23: `WalletContextService.loadUserWallets()` (usuario + wallets + wallet activa) solo se llamaba en el submit del login. Una recarga crea la app de cero con el token todavía en `localStorage` — el guard deja pasar — pero nadie volvía a cargar el contexto, y las páginas esperan una wallet activa que nunca llega. Se notaba poco porque en la PWA casi no se recarga.
- **Fix:** `DashboardLayoutComponent` (padre de todas las rutas del dashboard) llama a `loadUserWallets()` al crearse **si el contexto no está cargado** (`isLoaded()`, nuevo). La condición evita pedir `/users/me` dos veces justo después del login, que ya lo cargó.
- **Limitación conocida:** tras recargar, la wallet activa vuelve a ser la primera de la lista (no se recuerda la elegida), a diferencia del mes activo, que sí se persiste (Paso 52).

### Paso 71: Recordar la wallet activa al recargar

- **Problema:** la limitación que dejó el Paso 70 — tras recargar (F5), `loadUserWallets()` dejaba siempre como activa la primera wallet de la lista. Quien estaba en una wallet compartida volvía a la personal sin haberlo pedido.
- **Fix:** mismo mecanismo que el mes activo (Paso 52). `WalletContextService.setActiveWallet()` guarda el id elegido en `localStorage['active_wallet_id']`, y `loadUserWallets()` busca ese id en la lista recién traída; si no está, cae a la primera. Lectura y escritura van envueltas en `try/catch`: sin storage disponible, la app sigue funcionando con la conducta anterior.
- **Se guarda el id, no la wallet completa:** la wallet se toma siempre de la respuesta de `/users/me`, así trae los datos al día (un nombre o saldo inicial recién editado) y no queda una copia vieja en el navegador.
- **Casos que se resuelven solos con la caída a la primera:** wallet borrada, usuario que ya no es miembro, u otra cuenta que inicia sesión en el mismo navegador (el id guardado no está entre sus wallets). Por eso no hace falta limpiar la clave al cerrar sesión.
- **Efecto secundario deseado:** crear, editar o borrar *otra* wallet también llama a `loadUserWallets()`, y antes eso movía la wallet activa a la primera. Ahora te deja donde estabas.

### Paso 72: Avisos que no bloquean — toast para éxitos y errores, modal solo cuando aporta

- **Problema:** `NotificationService` mostraba **todo** como modal con "Aceptar": el inicio de sesión, "Deuda creada", "Tu nombre se actualizó" y unos 20 más. Un modal bloquea la pantalla hasta que se cierra, y en estos casos el usuario acababa de hacer la acción y ya veía el resultado (la deuda en la lista, el dashboard con el saludo). El clic no aportaba nada.
- **Regla adoptada** (guías de Material Design y Nielsen Norman Group): un modal se justifica solo si **(a)** hay una decisión que tomar, o **(b)** pasó algo que el usuario no provocó y se perdería si el aviso desapareciera solo. Todo lo demás es informativo y no bloquea.
- **`NotificationService` (`core/services/`):**
  - `success(message)` → `MatSnackBar`, 4 s, sin botón.
  - `error(message)` → `MatSnackBar`, 6 s, con botón "Cerrar". Un error se lee con más calma, pero tampoco bloquea: el formulario conserva lo escrito para reintentar.
  - `alert(message, title)` → el modal de siempre (`AlertDialogComponent`), reservado para el caso (b).
  - Se quitó el parámetro de título de `success`/`error`: un toast es una sola línea.
  - **Posición: arriba, bajo el toolbar** (`verticalPosition: 'top'` + `margin-top: 76px`). El default de Material (abajo) pasaba desapercibido: tras una acción la vista está arriba, y en mobile la parte de abajo compite con la barra del navegador. Bajo el toolbar y no encima, porque el toast de éxito (oscuro) se perdía contra el navy.
  - Al cambiar la implementación dentro del servicio, los ~38 llamados de la app cambiaron sin tocarlos uno por uno.
- **Qué quedó como modal:** "Sesión cerrada por inactividad" (el usuario no estaba mirando; al volver tiene que ver por qué está en el login) y "Tu sesión expiró" del interceptor. Las confirmaciones "¿Eliminar…?" no pasan por este servicio: siguen siendo `ConfirmDialogComponent`, porque son una decisión real con dos botones.
- **Login:** navega directo al dashboard con un toast de bienvenida que usa el primer nombre ("¡Hola, Marco! Qué bueno verte de nuevo."). Confirma el inicio de sesión y le da calidez sin pedir un clic. El nombre sale del usuario que ya devuelve `loadUserWallets()`, sin otra petición; si la cuenta no tiene nombre, el saludo va sin él. Las credenciales incorrectas se muestran **dentro del formulario**, sobre el botón Ingresar (mismo criterio que la card de email de Mi cuenta, Paso 69): un error de formulario se corrige ahí mismo. El mensaje distingue 401 ("Email o contraseña incorrectos.") de cualquier otra falla, en vez de mostrar el texto en inglés del backend.
- **Registro y restablecer contraseña:** antes esperaban el cierre del modal (`afterClosed`) para ir al login. Ahora muestran el toast y navegan al tiro; el toast sobrevive a la navegación porque vive en un overlay global, no en la página.
- **Estilo:** el toast de éxito usa el estándar de Material 3 (superficie invertida). El de error se tiñe con `--app-expense-surface` / `--app-expense` vía `mat.snack-bar-overrides` en `styles.scss`, que ya traen su variante de modo oscuro (Paso 67).
- **Fix de paso — modal de sesión expirada duplicado:** una pantalla dispara varias peticiones a la vez y todas volvían con 401; cada una abría su propio modal. Ahora el interceptor solo actúa si el token que mandó la petición **sigue guardado**: la primera lo borra y avisa, las demás lo encuentran borrado y no hacen nada.
- **Costo:** `MatSnackBar` suma ~16 kB al bundle inicial (588 → 603 kB), 3 kB sobre el presupuesto de advertencia de 600 kB. Se acepta: es una advertencia, no un error, y el peso comprimido es de unos 4 kB.

### Paso 73: Bloquear el botón mientras se envía — transacciones duplicadas por doble clic

- **Problema:** el formulario de transacción dejaba **Guardar** habilitado mientras esperaba la respuesta del backend. En producción esa espera puede llegar a varios segundos (Render y Neon en plan gratuito "despiertan" lento), y un usuario que vuelve a apretar porque "no pasó nada" mandaba otro `POST /transactions`: la transacción quedaba duplicada. Además, si fallaba, el error solo iba a la consola y el usuario no veía nada.
- **Fix — flag de envío en curso** (`isSaving` / `isSubmitting`) en los formularios que **esperan la respuesta con el formulario abierto**:
  - `TransactionFormComponent`: botón deshabilitado con texto "Guardando…", y el guard `if (... || this.isSaving) return` en `onSave()` (cubre también un Enter repetido). Mientras guarda, `dialogRef.disableClose = true` y Cancelar deshabilitado: cerrar a medio guardar dejaría la transacción creada pero la lista sin recargar. Un error ahora se muestra con `NotificationService.error`.
  - `LoginComponent` ("Ingresando…") y `RegisterComponent` ("Creando cuenta…"): mismo patrón.
  - El flag se apaga en `finalize()`, que corre tanto si la petición sale bien como si falla: nunca queda el botón bloqueado para siempre.
  - Las dos ramas de `onSave()` (crear/editar) se unificaron en un solo `request$` para no repetir el manejo de estado.
- **Qué no hizo falta tocar:** deudas, metas, categorías, aportes y wallets usan diálogos que **se cierran al primer clic** y devuelven los datos; la petición la hace la página después. El segundo clic ya no encuentra el botón. Los formularios de Mi cuenta, cambio y recuperación de contraseña ya tenían su flag desde los Pasos 63–69.
- **Descartado por ahora — idempotencia en el backend** (una clave única por envío que el servidor rechace si se repite): es la defensa completa contra reintentos de red, pero el caso real es el doble clic, y bloquear el botón lo resuelve sin migración ni cambios de API.

### Paso 74: Base de pruebas — suite e2e de autorización

- **Punto de partida:** hasta acá la verificación era manual (navegador, `curl`). Solo existían los tests de ejemplo que genera NestJS. Para una app que maneja plata y ya usan varias personas, la falta de pruebas automáticas era la deuda técnica más grande.
- **Enfoque adoptado — contrato primero:** cada pieza tiene un contrato explícito (qué recibe, qué devuelve, qué garantiza), y los tests verifican ese contrato de forma automática y repetible. Prioridad según el costo de que algo falle: (1) autorización, (2) cálculos de plata como funciones puras, (3) flujos críticos en el navegador. Se descarta perseguir porcentaje de cobertura o testear componentes de Angular uno por uno. Los tests aislados no reemplazan la prueba en el navegador real: los bugs de los Pasos 70–73 (F5, wallet reseteada, modal duplicado, doble clic) eran todos de *interacción* entre piezas que, cada una por separado, funcionaban bien.
- **Por qué empezar por autorización:** es el contrato más crítico ("nadie toca datos de una wallet ajena") y el que más fácil se rompe en silencio: basta olvidar un `checkWalletMembership` en un endpoint nuevo para filtrar datos financieros sin que nada visible falle.
- **Base de datos de pruebas real, no mocks:** `fintrack_test` en el mismo contenedor Postgres de desarrollo. Con mocks de Prisma, los tests verificarían que el código *llama* a ciertos métodos, no que la consulta real filtra bien (por ejemplo, el `walletId` en el `where` de `bulkMove`). `test/setup-env.ts` fija `DATABASE_URL` antes de que se cargue la app (dotenv no pisa variables ya definidas) y **aborta si el nombre de la base no contiene "test"**, porque la suite vacía la base. `test/global-setup.ts` aplica las migraciones una vez por corrida.
- **`configureApp()` (`src/app.setup.ts`, nuevo):** el `ValidationPipe` global y CORS salen de `main.ts` a una función que usan tanto `main.ts` como los tests. Si el test armara su propia configuración, podría pasar contra una app distinta de la de producción (por ejemplo, sin `whitelist`).
- **Helpers (`test/helpers/`):** `createTestApp()` levanta el `AppModule` completo sin abrir puerto (supertest le habla al servidor en memoria); `resetDatabase()` hace `TRUNCATE ... CASCADE` de todas las tablas menos `_prisma_migrations`; `createUser()` y `seedWallet()` crean usuarios y datos **a través de la API**, no escribiendo en la base, para que cada dato pase por las mismas validaciones que en producción.
- **`test/authorization.e2e-spec.ts` — 47 tests, ~5 s.** Escenario: Ana (dueña, con datos), Beto (usuario válido pero ajeno) y Carla (MEMBER de una wallet compartida con Ana).
  - **Tabla de intrusión (35 casos con `it.each`):** Beto intenta leer, crear, editar y borrar en cada endpoint con datos de wallet (categorías, subcategorías, transacciones, operaciones en lote, deudas, metas, dashboard, wallet) → siempre 403. La tabla es el punto de extensión: todo endpoint nuevo agrega su fila.
  - **Referencias cruzadas:** Beto opera en *su* wallet pero apuntando a recursos de Ana (subcategoría ajena al crear, deuda ajena al vincular, ids ajenos en copiar/mover en lote) → 403 o `count: 0`.
  - **Datos intactos:** tras todos los intentos, la transacción y la categoría de Ana siguen iguales. Un 403 que alcanzó a modificar algo antes de fallar también sería un bug.
  - **Roles:** el MEMBER usa la wallet compartida (ve miembros, crea categorías) pero no puede editarla ni borrarla.
  - **Sin token / token inventado → 401.**
- **Verificación de que los tests sirven:** se comentó a propósito el chequeo de permisos de `getCategoryById` y la suite falló en el caso exacto ("ver una categoría": esperado 403, recibido 200). Un test que nunca falló no demuestra nada.
- Se eliminó `test/app.e2e-spec.ts` (el "Hello World" de ejemplo de NestJS), que no verificaba nada del dominio.
- El resultado de esta primera corrida fue que **la autorización ya estaba bien**: el aporte de la suite es que de aquí en adelante se mantenga así de forma automática.

### Paso 75: Tests de navegador (Playwright) para los flujos críticos

- **Objetivo:** fijar en el repo las verificaciones en navegador que hasta ahora se hacían con scripts sueltos y se perdían. Son la capa que atrapa lo que los tests aislados no ven: los bugs de los Pasos 70–73 eran todos de interacción (ciclo de vida de Angular, peticiones en paralelo, doble clic con el backend lento).
- **Stack de pruebas aislado:** `playwright.config.ts` levanta con `webServer` un backend propio en :3100 contra `fintrack_test` y un `ng serve` en :4300 con una configuración nueva `e2e` en `angular.json` (`fileReplacements` → `environment.e2e.ts`, mismo mecanismo que producción). Se pueden correr con los servidores de desarrollo abiertos y nunca ensucian la base de desarrollo. El backend corre con `ts-node --transpile-only` desde `src/` y no con `nest start`, porque este último compila a `dist/`, la misma carpeta que usa el `--watch` de desarrollo. Mismo seguro que la suite del backend: aborta si la URL de la base no contiene "test".
- **`@playwright/test` fijado en 1.62.1** (`--save-exact`): la versión de Playwright y la de su Chromium van amarradas; fijarla evita que un `npm install` traiga una versión que exija descargar otro navegador.
- **Datos por la API, no por la UI:** `e2e/helpers.ts` crea usuarios, categorías y wallets compartidas con peticiones directas al backend, con emails únicos por test. La UI se usa solo para lo que el test verifica. Al no compartir datos, los tests corren en paralelo sin limpiar la base entre ellos.
- **Selectores como los ve un usuario:** `getByRole('button', { name: 'Guardar' })`, `getByLabel('Email')`, nunca clases CSS internas. Un rediseño visual no rompe los tests; renombrar un botón sí, y es correcto que avise. Particularidad de Material: con un `mat-select` vacío la etiqueta flota encima del control y bloquea el clic directo, así que `pickOption()` hace clic en el `mat-form-field` completo, igual que una persona.
- **`slowDown()`:** intercepta las peticiones al backend con `page.route`, les agrega una demora (simula Render despertando) y cuenta cuántas salieron. Es lo que permite probar el doble clic de forma determinista.
- **7 tests (~45 s incluido el arranque de los servidores):**
  - `auth.spec.ts`: credenciales incorrectas dentro del formulario sin modal; login correcto con bienvenida por el primer nombre; cinco clics en Ingresar con el backend lento → un solo `POST /auth/signin` (Pasos 72–73).
  - `transactions.spec.ts`: cinco clics en Guardar con el backend lento → un solo `POST /transactions` y una sola transacción en la base (Paso 73).
  - `session.spec.ts`: F5 dentro del dashboard mantiene saludo y wallet (Paso 70); la wallet compartida elegida sobrevive a la recarga (Paso 71); un token vencido muestra **un** solo modal y vuelve al login (Paso 72).
- **Paralelismo limitado a 2 workers:** con 7 navegadores a la vez, el `ng serve` recién iniciado (compila bajo demanda) no alcanzaba a responder dentro de los 5 s por defecto. Con 2 workers y 10 s de espera es estable.
- **Verificación de que los tests sirven:** se quitó el bloqueo del botón de la transacción (falla en "el botón debería estar deshabilitado") y la recarga del contexto del layout (falla en "el saludo debería estar visible tras F5").

### Paso 76: Progreso de deudas como funciones puras (contrato + tests primero)

- **Problema detectado:** en `DebtService.withProgress`, mientras una deuda no tenía pagos vinculados, la fecha estimada de término se calculaba como `startDate` (la fecha de la **primera** cuota) + las cuotas **restantes**, ignorando las ya pagadas al registrarla. Una deuda de 12 cuotas que partió en julio y llevaba 4 pagadas aparecía terminando en marzo en vez de junio. Además, el formulario pedía los datos en términos poco naturales ("fecha del primer pago", "plata ya pagada") para quien registra una deuda en curso.
- **Rediseño acordado (se implementa en los Pasos 76–78):** dos tipos de deuda, modelados según cómo las informan los bancos y casas comerciales:
  - **En cuotas** (hipotecario, consumo, tarjetas, casas comerciales): el avance se mide en **cantidad de cuotas**, no en pesos. Cada pago registrado es una cuota, aunque el monto varíe; eso es lo que permite el hipotecario en UF, cuya cuota en pesos cambia cada mes. La cuota tiene unidad (`CLP` o `UF`), y el registro parte de "cuántas pagadas" y "cuándo vence la próxima", igual que la vista del banco ("dividendo 42 de 300, vence el 1 de diciembre").
  - **Monto libre** (préstamo familiar): un total del que se descuenta cada pago, del monto que sea. No tiene fecha fija; solo una estimación al ritmo de los últimos 3 pagos, marcada como estimación.
- **Este paso: solo el "cerebro", sin base de datos ni pantallas** — `src/debt/debt-progress.ts`:
  - `computeInstallmentProgress(deuda, { today, ufValue })` → cuotas pagadas y restantes, número de la próxima, próximo vencimiento, fecha de la última cuota, días al vencimiento, estado (`UP_TO_DATE` / `DUE_SOON` a 7 días o menos / `OVERDUE` / `PAID`), avance, valor de la cuota en pesos y saldo estimado.
  - `computeFreeAmountProgress(deuda)` → pagado, saldo, avance, ritmo promedio y término estimado.
  - **Funciones puras:** "hoy" y el valor de la UF entran como parámetros, sin `new Date()` ni llamadas a una API adentro. Con las mismas entradas, siempre dan la misma salida, y por eso se pueden testear con fechas exactas (por ejemplo, "el 28 de noviembre faltan 3 días: por vencer").
- **Decisiones que el contrato fija:**
  - Las fechas se calculan desde **un ancla fija** (el vencimiento de la próxima cuota al registrar la deuda) + N meses, nunca mes a mes. Por eso una cuota que vence el 31 cae el 28 en febrero y **vuelve al 31** en marzo. `addMonthsClamped` reemplaza a `addMonthsUTC`, que convertía 31 de enero + 1 mes en 3 de marzo.
  - El valor en pesos de una cuota en UF tiene un **origen explícito** (`installmentValueSource`): UF del día → si no la hay, el último pago registrado (el más reciente **por fecha**) → si tampoco hay, `null` (`UNKNOWN`). No se inventa un monto: la UI muestra "sin estimación" en vez de un número falso.
  - Pagos de más no generan cuotas ni saldos negativos.
- **Contrato: `debt-progress.spec.ts`, 27 tests**, escritos antes que la implementación (la primera corrida falló porque el módulo no existía). Usan casos reales: el hipotecario (UF 8,44, 41 de 300, vence el 1 de diciembre → dividendo 42, término el 1 de junio de 2048, $348.778 con UF $41.324,4), una tarjeta de 12 cuotas de $45.000 y un préstamo familiar de $3.000.000 con pagos irregulares. Bordes cubiertos: vencimiento el mismo día, el límite exacto de 7 días, atraso, vencimiento el 31 y años bisiestos, sin UF, sin pagos, sobrepago y deuda terminada.
- **Todavía no se usa en ninguna parte:** el Paso 77 agrega los campos nuevos al modelo y conecta `DebtService` a estas funciones; el bug de fechas queda corregido en producción a partir de ese paso.

### Paso 77: Deudas conectadas a su subcategoría — los pagos se vinculan solos (backend)

- **Problema:** el vínculo entre un pago y su deuda era un campo opcional de la transacción (`debtId`, Paso 61) que había que elegir a mano cada vez. Si se olvidaba, el pago no sumaba a la deuda, y es justo lo que se olvida.
- **Decisión de modelado — cada deuda ES una subcategoría:** al crear una deuda se crea (o reutiliza) una subcategoría con su nombre dentro de la categoría **"Deudas"**, que también se crea si no existe (búsqueda sin distinguir mayúsculas, para respetar una "deudas" creada a mano). `Debt.subcategoryId` es `@unique`: una subcategoría pertenece a lo más a una deuda. **Un pago es cualquier GASTO registrado en esa subcategoría**: borrarlo o moverlo a otra subcategoría lo descuenta solo, y los ingresos no cuentan. `Transaction.debtId` se elimina: el vínculo ya no se guarda, se deduce, así que no puede desincronizarse.
  - Bonus para el presupuesto (Paso 79+): la línea de deudas pasa a ser simplemente el presupuesto de la categoría "Deudas", sin caso especial ni riesgo de contar doble.
- **Solo cuentan los gastos registrados después de crear la deuda** (`transaction.createdAt >= debt.createdAt`): lo pagado antes ya está en "cuotas/plata ya pagadas". Importa cuando se reutiliza una subcategoría que ya tenía gastos. Se usa `createdAt` (un instante) y no la fecha del gasto (un día) para no depender del huso horario.
- **Borrar:** borrar la deuda **conserva** su subcategoría y los gastos, porque lo que se pagó es historial real. Lo que no se puede es borrar la subcategoría mientras la deuda existe: `onDelete: Restrict` en la base, y `SubcategoryService` lo explica con un 409 ("es la de la deuda X; elimina primero la deuda"). Renombrar la deuda renombra su subcategoría en la misma transacción.
- **Modelo:** enums `DebtKind` (`INSTALLMENTS` / `FREE_AMOUNT`) y `AmountUnit` (`CLP` / `UF`). Campos de cuotas: `totalInstallments`, `installmentValue`, `unit`, `initialPaidInstallments` y `nextDueDateAtStart` (el ancla del Paso 76). Campos de monto libre: `totalAmount` e `initialPaidAmount`. Son nullable a nivel de base porque dependen del tipo; el DTO exige los que corresponden con `@ValidateIf`. `startDate` desaparece.
- **Migración `20261112120000_debt_kinds_and_subcategory_link`:** se partió de cero con las deudas (no había datos que conservar en producción). La migración empieza con `DELETE FROM "Debt"`, porque el modelo anterior no tiene cómo llenar `kind` ni `subcategoryId`, que son obligatorios. Los gastos que eran pagos no se tocan; solo pierden el `debtId`. Como `prisma migrate dev` no corre en una terminal no interactiva, el SQL se generó con `prisma migrate diff` y se aplicó con `migrate deploy`, el mismo comando que corre Render.
- **`UpdateDebtDto` escrito aparte:** con `PartialType(CreateDebtDto)`, las validaciones condicionadas a `kind` se saltarían todas al editar (el tipo no viaja en la edición). El tipo no se puede cambiar: cuotas y monto libre se describen con datos distintos.
- **UF — `UfService` (`common/indicators/`, módulo nuevo `IndicatorsModule`):** consulta `mindicador.cl/api/uf` (API pública y gratuita con los indicadores del Banco Central), con un timeout de 4 s y caché en memoria de 6 h. Si falla, devuelve el último valor conocido o `null`, y el cálculo cae al último pago registrado o a "sin estimación" (Paso 76). Solo se consulta si alguna de las deudas pedidas está en UF, y una sola vez por listado.
- **`DebtService` es "pegamento":** busca los datos (deuda + gastos de su subcategoría, UF, hoy) y se los pasa a `computeInstallmentProgress` / `computeFreeAmountProgress`. **"Hoy" es la fecha de Chile** (`Intl` con `America/Santiago`): con la fecha UTC, entre las 21:00 y la medianoche chilena ya sería "mañana" y el estado de la cuota cambiaría antes de tiempo. La respuesta trae los datos guardados más un objeto `progress`.
- **Contrato: `test/debts.e2e-spec.ts`, 25 tests escritos antes de la implementación**, con la UF fijada en $41.324,4 mediante `overrideProvider(UfService)` (los tests nunca dependen de internet), más una segunda app con UF `null` para probar la API caída. Cubre: creación de "Deudas" y la subcategoría, el hipotecario (dividendo 42, término en junio de 2048), pagos que suman y descuentan solos, ingresos que no cuentan, reutilización de "Deudas" y de una subcategoría existente sin contar gastos previos, el 409 al borrar la subcategoría, el renombre, que borrar la deuda conserva el historial, nombres duplicados, monto libre y validaciones.
  - **Falso verde detectado:** en la fase roja, los 8 tests de validación ya pasaban porque la API vieja rechazaba *cualquier* deuda con el formato nuevo. Ahora cada uno verifica que el error nombre el campo correcto, y hay un caso de control (la misma deuda válida da 201).
  - La tabla de intrusos de `authorization.e2e-spec.ts` suma "crear deuda" y pierde el caso de `debtId` ajeno, que ya no existe; las referencias cruzadas quedan cubiertas por el caso de "subcategoría ajena".
- **Verificado contra la API real:** el hipotecario con la UF del día ($41.316,06) da ≈ $348.708, contra $348.778 en el banco. La diferencia es que el banco usa la UF del día del vencimiento; por eso la UI mostrará el monto con "≈".
- **Pendiente para el Paso 78:** el frontend todavía usa el formato anterior (la página de Deudas y el selector de deuda del formulario de transacción), así que este paso **no se despliega solo**.

### Paso 78: Pantallas de deudas — tarjetas tipo banco y pagos con un clic (frontend)

- **Objetivo:** que registrar y seguir una deuda se sienta como mirar la app del banco ("Cuota 42 de 300 · UF 8,44 ≈ $348.778 · vence el 1 dic") y que pagar no requiera recordar nada.
- **Tipos (`debts/services/debt.service.ts`):** `Debt` pasa a ser una **unión discriminada** (`InstallmentDebt | FreeAmountDebt` por `kind`). En el template, dentro de `@if (debt.kind === "INSTALLMENTS")`, TypeScript sabe que `debt.progress` trae `nextInstallmentNumber`, `status`, etc.: no hay campos opcionales "por si acaso".
- **Formulario de deuda (`DebtFormDialogComponent`), reescrito en el lenguaje de las cuotas:**
  - Selector **En cuotas / Monto libre** (`mat-button-toggle-group`); cada tipo pide solo sus campos. Los del otro tipo se **deshabilitan**, así no se validan ni se envían. En cuotas: valor de la cuota con selector **Pesos / UF**, total de cuotas, cuotas ya pagadas y día de vencimiento. Monto libre: total y lo ya pagado.
  - **La fecha de la próxima cuota no se tipea.** El adaptador nativo de fechas de Material interpreta "01-12-2026" al estilo estadounidense (12 de enero), y es un bug que afecta a todos los datepickers de la app. Aquí se pide el **día del mes** y se ofrecen **dos fechas concretas** (este mes y el siguiente) como botones; la app preselecciona la más probable (si el día ya pasó este mes, el siguiente). Al editar, cambiar el día mantiene el mes de la cuota registrada.
  - **Resumen en vivo antes de guardar:** "Próxima: cuota 42 de 300 · te quedan 259 cuotas · terminas en junio 2048". Si un dato está mal, se nota antes de crearla.
  - Validador de grupo: las cuotas ya pagadas no pueden superar el total (mismo criterio que la API).
- **Tarjetas (`DebtsComponent`):**
  - En cuotas: titular "Cuota N de M", chip de estado del mes (Al día / Vence en N días / Vence hoy / Atrasada N días / Pagada), valor de la cuota (en UF, con "≈ $" y el origen del monto si viene del último pago; "sin estimación en pesos" si no hay cómo estimarlo), "Vence el …", barra de avance, cuotas restantes y mes de término.
  - Monto libre: "Pagado $X de $Y", saldo, porcentaje y "Al ritmo actual, terminas ~mes año (estimado)", o una invitación a registrar pagos si todavía no hay con qué estimar.
  - Los colores salen de los tokens del tema (`--app-income`, `--app-expense`, `--app-accent`, `--app-cat-4` mezclado para "por vencer"), así que funcionan en modo oscuro sin reglas aparte.
- **"Registrar pago" con un clic:** abre el `TransactionFormComponent` con `preset` (categoría "Deudas", la subcategoría de la deuda y el monto de la cuota en pesos). Al guardarlo, la cuota se suma sola por el vínculo del Paso 77. Como la subcategoría depende de la categoría (se cargan en cadena), el preset la deja "pendiente" (`pendingSubcategoryId`) hasta que llega la lista.
- **Formulario de transacción inteligente:** desaparece el selector manual "Vincular a una deuda". Si la subcategoría elegida es la de una deuda (y es un gasto nuevo), muestra "Cuota 42 de 300 · se suma a tu deuda Hipotecario" y propone el monto de la cuota y una descripción, **solo en los campos vacíos**: nunca pisa lo que el usuario escribió. Al editar una transacción existente no se muestra, porque ese pago ya está contado.
- **Fechas "solo día" sin `Date` local:** `isoDay`, `addMonthsToIsoDay`, `formatShortDay` y `formatMonthYear` (`shared/utils/date.util.ts`) trabajan con strings `YYYY-MM-DD` en UTC, y los formateadores quitan el punto de las abreviaturas de `es-CL` ("dic." → "dic") para que el texto sea estable.
- **Tests — `e2e/debts.spec.ts` (4 escenarios, escritos antes):** registrar el hipotecario por la UI y ver la tarjeta; "Registrar pago" abre la transacción ya lista y la tarjeta pasa a la cuota 43 con vencimiento el 1 de enero; el formulario de transacción reconoce la subcategoría de una deuda y propone el monto; tarjeta de monto libre con estimación.
  - **Reloj y UF fijos:** `page.clock.setFixedTime` congela el reloj del navegador en el 12 de noviembre de 2026, y el backend de pruebas recibe `UF_FIXED_VALUE` (nuevo en `UfService`, solo para ese stack). Los textos esperados no dependen del día ni de internet.
  - Los toggles de Material con selección única se exponen como **radios** (`role="radio"`, `aria-checked`) y no como botones, así que los tests los buscan por ese rol, que es el que usan los lectores de pantalla.
  - `pickOption` pasó a `helpers.ts` para compartirlo entre specs.
- **Revisión visual** en claro, oscuro y celular (390 px), con capturas. Se corrigieron el selector de tipo cortado bajo el título del diálogo, los botones de fecha de anchos distintos, espacios raros en la pista de la página (texto suelto como hijo de un `flex`) y "Terminas en …" partido en dos líneas.
- **Observado en la prueba real:** mindicador.cl estuvo inaccesible un rato (cortaba la conexión TLS) y la tarjeta del hipotecario mostró "sin estimación en pesos", que es el plan B diseñado. **Limitación conocida:** la caché de la UF vive en memoria, y en Render (plan gratuito) el backend se duerme y reinicia seguido, perdiendo el último valor conocido. Mejora posible: persistir la última UF obtenida en la base.
- **Pendiente anotado:** el adaptador nativo de fechas interpreta mal las fechas tipeadas a mano en todos los datepickers (ej. el de la transacción). Corregirlo implica un `DateAdapter` propio con formato `DD-MM-YYYY`.
- Con este paso, los Pasos 77 (backend) y 78 (frontend) se despliegan juntos: el frontend anterior no entiende el formato nuevo de deuda.

### Paso 79: Fechas tipeadas a mano — adaptador día-mes-año

- **Bug:** las fechas escritas a mano en los datepickers se guardaban con día y mes cruzados. "01-12-2026" quedaba como **12 de enero**, "5-1-27" como 1 de mayo, y "15.3.2027" ni siquiera se aceptaba (mes 15). Además, al salir del campo, la app reescribía "1/12/2026" como "12-01-2026". Elegir la fecha en el calendario sí funcionaba, por eso pasó desapercibido.
- **Causa:** `NativeDateAdapter.parse` de Material hace `new Date(Date.parse(value))`, y su propio código lo dice: *"We have no way using the native JS Date to set the parse format or locale, so we ignore these parameters"*. `Date.parse` asume el formato de EE.UU. (mes-día-año). Mostrar fechas sí respetaba `es-CL` (usa `Intl`); el problema era solo al **leer** lo tipeado.
- **Fix — `ClDateAdapter` (`shared/utils/cl-date-adapter.ts`):** extiende `NativeDateAdapter` y reemplaza **solo `parse`**. Acepta día-mes-año con `-`, `/` o `.`, día y mes de uno o dos dígitos, y año de 4 o 2 dígitos (2 dígitos → 20xx). Valida que la fecha exista: `new Date(2026, 1, 31)` no falla, se "desborda" al 3 de marzo, así que se comprueba que día y mes no hayan cambiado al armarla, y si cambiaron devuelve una fecha inválida (el datepicker marca el error y el formulario no deja guardar). Mostrar, calendario y nombres de meses siguen siendo los nativos.
- **Por qué no funcionó al primer intento:** registrarlo en `app.config.ts` no bastaba. `MatNativeDateModule` estaba en `MATERIAL_MODULES` (importado por casi todos los componentes) y en `MonthSelectorComponent`, y en componentes standalone un módulo importado **vuelve a registrar sus proveedores** en un inyector más cercano al componente, que le gana al raíz. Se quitó de ambos: el `DateAdapter` se provee una sola vez, en `app.config.ts`, con `provideNativeDateAdapter()` (formatos de visualización) seguido de `{ provide: DateAdapter, useClass: ClDateAdapter }`.
- **Tests — `e2e/dates.spec.ts` (6 escenarios, escritos antes):** tipean la fecha sin usar el calendario y verifican **en la API** el día que quedó guardado: `01-12-2026`, `1/12/2026`, `15.3.2027` y `5-1-27`; que `31-02-2026` no deja guardar; y que al salir del campo la fecha se muestra como `01-12-2026`. En la fase roja, los 5 primeros mostraron el bug con datos reales ("2026-12-01" esperado, "2026-01-12" guardado). El caso del 31 de febrero ya pasaba antes porque el navegador tampoco lo entendía; ahora pasa por la validación propia. El navegador de meses (que usa el mismo calendario) se verificó a mano.
- **Datos que pudieron quedar mal:** cualquier transacción tipeada a mano antes de este paso con día ≤ 12. Para revisarlas se preparó una consulta SQL que busca la huella del error: la fecha guardada está lejos del día en que se registró, pero al invertir día y mes cae a menos de una semana. Es una lista para **revisar a mano**: en la base local, los 4 resultados fueron falsos positivos (datos de demo cargados con fechas pasadas a propósito).

### Paso 80: Presupuesto — el "cerebro" como funciones puras (contrato + tests primero)

- **Qué es el presupuesto (decisiones de producto):** un **plan del mes**, no una lista de topes. Muestra ingresos, compromisos de deudas, lo planificado por categoría y lo que queda **sin asignar**. Es solo por categoría (por subcategoría sería engorroso), lo puede editar cualquier miembro de la wallet y cada mes parte de cero (el sobrante ya se refleja en Ahorro).
- **Las deudas NO se presupuestan:** son contratos ya asumidos y se gestionan en su página. Tratarlas en dos lados daría dos versiones de lo mismo. Pero ignorarlas inflaría "sin asignar" con plata que ya está comprometida, así que el presupuesto **lee** de las deudas una lista de solo lectura con los compromisos del mes (qué cuota cae, cuánto es y si ya se pagó) y resta su total. No se editan, no se aceptan con un botón (no son una decisión) y no tienen barra ni color.
- **Este paso: solo la lógica, sin base de datos ni pantallas** — `src/budget/budget-logic.ts`:
  - `resolveBudget(entradas, mes)` → qué presupuesto aplica. Los montos se guardan **con fecha y alcance**: `FROM_MONTH` ("desde este mes en adelante") y `ONLY_MONTH` ("solo este mes"); `amount: null` significa "sin presupuesto". Gana el ajuste de ese mes; si no hay, el último `FROM_MONTH` que empezó ese mes o antes. *Descartado:* guardar un monto habitual fijo en la categoría, porque al cambiarlo se reescribiría lo planificado en los meses pasados.
  - `budgetStatus(presupuesto, gastado)` → verde bajo el 80%, amarillo entre el 80% y el 100% (**llegar justo al 100% es amarillo**: llegaste, no te pasaste) y rojo sobre el 100%. "Lo que queda" es negativo cuando te pasaste. Con presupuesto 0 y gastos, el porcentaje es `null` para no mandar un infinito a la pantalla.
  - `summarizePlan({ ingresos, compromisos, líneas })` → planificado, gastado, **sin asignar = ingresos − compromisos − planificado** (puede quedar negativo) y estado general. Lo gastado en categorías **sin** presupuesto se informa aparte y no entra en el porcentaje general, que mide "¿cómo voy con lo que planifiqué?".
  - `debtCommitmentsForMonth(deudas, mes)` → para deudas en cuotas, la cuota del mes es `inicialesPagadas + 1 + (meses desde el ancla)`, con la misma ancla fija del Paso 76. Fuera del rango 1..total (deuda que no empieza o que ya terminó) no hay compromiso. Está pagada si las cuotas pagadas a hoy llegan a ese número. Para el **monto libre** se usa, en orden: lo pagado de verdad ese mes → el **pago mensual habitual** (campo nuevo, ej. $300.000, porque "casi siempre pagamos 300 lucas") → el ritmo promedio, marcado como estimado. Una cuota sin monto (UF caída, préstamo sin pagos) aparece en la lista pero no suma, y se informa cuántas son.
- **Contrato: `budget-logic.spec.ts`, 37 tests** escritos antes (la primera corrida falló porque el módulo no existía). Dos hallazgos de la fase verde:
  - Error de tipos en el propio test: con `CommitmentDebt` declarado como unión, `{ ...hipotecario(41), installmentValueClp: null }` no compila. Se separó en `InstallmentCommitmentDebt` y `FreeAmountCommitmentDebt` (la unión se mantiene), y cada ayudante del test declara exactamente cuál devuelve.
  - Un test esperaba la última cuota de la tarjeta en julio, pero con la cuota 5 en noviembre la 12 cae en **junio**: la función tenía razón y se corrigió el test. Ante un rojo, primero hay que preguntarse quién tiene razón, haciendo la cuenta a mano, antes de tocar el código.
- **Todavía no se usa en ninguna parte:** el Paso 81 agrega el modelo (entradas de presupuesto y el pago mensual habitual de la deuda), los endpoints y la tabla de autorización.

### Paso 81: Presupuesto — backend (modelo, API y compromisos de deudas)

- **Modelo:** `BudgetEntry` (`categoryId`, `year`, `month`, `scope` = `FROM_MONTH` / `ONLY_MONTH`, `amount` nullable) con `@@unique([categoryId, year, month, scope])`, para que volver a guardar el mismo mes y alcance **actualice** en vez de duplicar. `onDelete: Cascade` desde la categoría: si se borra la categoría, no quedan montos huérfanos. En `Debt` se agrega `plannedMonthlyPayment` (pago mensual habitual de las deudas de monto libre). La migración `20261115120000_budget_entries_and_planned_payment` **solo agrega** (una tabla y una columna opcional), así que es segura de desplegar sola.
- **API (`BudgetModule`):**
  - `GET /budget?walletId&year&month` → `{ summary, categories[], commitments }`. Cada categoría trae `budget`, `source` (ajuste del mes / habitual / ninguno), `spent` (gastos de ese mes) y `status` (color, porcentaje, restante; `null` si no tiene presupuesto). `summary` es `summarizePlan` y `commitments` es `debtCommitmentsForMonth` (Paso 80).
  - `PUT /budget/entries` → guarda o quita (`amount: null`) un monto. La wallet se deduce de la categoría y se verifica la membresía con `PermissionsService`.
- **Qué categorías entran al presupuesto (`isBudgetable`):** quedan fuera la categoría de las deudas (cualquier categoría con subcategorías de deudas), porque sus pagos ya están en los compromisos y presupuestarla sería contarlos dos veces; y las categorías **solo de ingresos** (han tenido ingresos y nunca un gasto, ej. Ingresos → Sueldo), para que no inflen el "N sin presupuesto". Se decide con el historial completo de la categoría (`distinct` por subcategoría y tipo) y no solo el mes, para que "Ingresos" no aparezca en un mes en que todavía no llega el sueldo.
- **Semántica de "desde este mes" al guardar (`upsertEntry`, en una transacción):** borra el ajuste puntual de **ese** mes (si no, le seguiría ganando y el cambio no se vería) y los `FROM_MONTH` **posteriores** (si no, cortarían el cambio más adelante). Respeta los `ONLY_MONTH` futuros (un ajuste planificado a propósito, ej. un cumpleaños en febrero) y no toca los meses anteriores.
- **Compromisos de deudas — `DebtService.getCommitmentDebts(walletId, mes)`:** vive en el módulo de deudas y no en el presupuesto, porque solo ese servicio sabe qué gastos son pagos de qué deuda (subcategoría + `createdAt`, Paso 77) y cómo se calcula su progreso (UF incluida). Devuelve las deudas en el formato `CommitmentDebt` de `budget-logic.ts`, con lo pagado en el mes para las de monto libre. `DebtModule` lo exporta y `BudgetModule` lo importa. No verifica permisos porque lo llama `BudgetService` después de hacerlo. Es la única dependencia entre ambos módulos, y va en una sola dirección (presupuesto → deudas).
- **`monthRangeUtc`** (exportado desde `debt.service.ts`) entrega el rango `[inicio, fin)` de un mes en UTC, igual que las fechas "solo día" de las transacciones. Lo usan tanto lo pagado en el mes como lo gastado e ingresado.
- **Tests escritos antes — `test/budget.e2e-spec.ts` (21) + 2 filas en la tabla de intrusos** (ver y definir el presupuesto de otra wallet → 403). Escenario de diciembre 2026 con sueldo, supermercado, salidas, el hipotecario en UF y el préstamo familiar con $300.000 habituales. Cubre: ingresos y gastado solo del mes (un gasto de noviembre no se cuela), exclusión de Deudas e Ingresos, compromisos (cuota 42, $300.000 habituales), "sin asignar", las cuatro reglas de guardado (desde / solo este mes / no duplica / pisa los desde posteriores pero respeta los ajustes futuros), quitar con `null`, rojo con lo que te pasaste, que el pago del hipotecario marque la cuota pagada sin contarse como gasto de ninguna categoría, el pago habitual editable y validaciones que nombran el campo. La primera corrida falló completa con 404 (la ruta no existía).
- **Verificación de que los tests sirven:** se quitó el borrado del ajuste puntual en "desde este mes" y fallaron dos tests: diciembre quedaba en $420.000 (el ajuste viejo) en vez de $350.000.
- **Probado contra el backend local** con la UF real de mindicador.cl.

### Paso 82: Página Presupuesto — planificar y seguir el mes

- **Ruta `/dashboard/budget`** e ítem **"Presupuesto"** en el menú, después de Transacciones. Sigue la wallet activa y el **mismo navegador de meses** del Home (`PeriodContextService`): si el Home está en diciembre, el presupuesto abre en diciembre.
- **Estructura (componente + service agnóstico, el patrón de toda la app):** `budget/services/budget.service.ts` solo habla HTTP (`getPlan`, `upsertEntry`) con los tipos de la API. `BudgetComponent` ordena y da formato a lo que llega, sin recalcular nada. *Descartado:* un "facade" de página entre ambos. Para el tamaño de esta app sería una capa más sin un problema concreto que resolver; se reevaluará si una página empieza a coordinar demasiados servicios.
- **Qué muestra:**
  - **El plan:** ingresos − compromisos de deudas − planificado = **sin asignar** (en rojo y con aviso si queda negativo).
  - **"¿Cómo voy?":** un número grande (% del plan gastado) + un **medidor**. *Descartado:* la dona que se había conversado. Un solo porcentaje contra un tope se lee mejor como barra (el ojo compara largos mejor que ángulos), y así el total habla el mismo lenguaje que cada categoría.
  - **Compromisos de deudas** (solo lectura): ✓/○ por deuda, cuota y vencimiento o "pago mensual habitual", total, "pagado N de M" y link a Deudas.
  - **Una línea por categoría con presupuesto**, ordenada primero por lo que necesita atención (te pasaste → cerca del tope → vas bien) y luego por nombre, con "Te quedan $X" o "Te pasaste $X" y un chip "solo este mes" si es un ajuste puntual.
  - **"Sin presupuesto (N)"**, con lo gastado en esas categorías y un "Definir" por cada una.
- **Color de estado:** el medidor lleva el estado en el relleno (verde / ámbar / rojo) sobre una pista del mismo color más clara (`color-mix`, 18%). El color se define una vez por bloque con `data-status` y lo heredan barra, pista e ícono. Nunca va solo: siempre lo acompañan un ícono y un texto ("Vas bien" / "Cerca del tope" / "Te pasaste"), porque verde y ámbar son casi iguales para el daltonismo protán. Se agregó **`--app-warning`** (`#b8860b` claro / `#e0b030` oscuro) como color de estado propio, distinto del amarillo de la paleta de categorías. Se validó con el script de dataviz: la propuesta inicial (`#b26a00`) quedaba a ΔE 13,3 del rojo, bajo el mínimo de 15, y la elegida queda en 19,6 / 18,9 con contraste ≥ 3:1.
- **`BudgetEntryDialogComponent`:** monto mensual, alcance **"Solo diciembre" / "Diciembre y los siguientes"** (por defecto el segundo, o el primero si se está editando un ajuste puntual) y "Quitar presupuesto" con el alcance elegido. Obtiene `MAT_DIALOG_DATA` con `inject()` y no por constructor, porque el formulario se crea como propiedad de la clase y necesita `data` antes de que corra el constructor.
- **Tests (2, solo el flujo principal; las reglas ya están probadas en el backend):** el plan muestra ingresos, compromisos y sin asignar correctos, y definir el presupuesto de una categoría muestra su barra en ámbar con "Te quedan $60.000". Usan `data-testid` solo para los bloques sin un rol o texto único (el resumen, los compromisos, cada línea), porque el mismo monto puede aparecer en dos bloques. Revisión visual en escritorio y celular: se corrigieron montos y links que se partían en dos líneas (`white-space: nowrap`).

### Paso 83: La wallet por defecto cambiaba al azar — orden fijo de las wallets del usuario

- **Bug:** cuando no hay una wallet recordada (primer ingreso, o un dispositivo nuevo), el frontend activa la **primera** de `/users/me` (Paso 71). Esa lista sale de `JwtStrategy` sin `orderBy`, y en SQL, sin `ORDER BY` el orden no está garantizado. Con pocas filas Postgres lee la tabla de corrido (orden de inserción, que justo es el esperado). Con muchas usa el índice `(userId, walletId)`, que ordena por el **UUID de la wallet**, es decir, al azar. Así, una persona con una wallet compartida podía entrar a veces a la compartida y a veces a la personal.
- **Cómo apareció:** el test de Playwright "la wallet elegida se recuerda al recargar" falló dos veces de forma intermitente (Pasos 78 y 82). La captura mostró "Cartera: Casa" donde el test esperaba "Personal". El test no era inestable: estaba mostrando un comportamiento aleatorio real de la app.
- **Fix:** `memberships` con `orderBy: [{ wallet: { type: 'asc' } }, { wallet: { createdAt: 'asc' } }]`: la personal primero (por el orden del enum `PERSONAL < SHARED`) y luego las compartidas en el orden en que se crearon.
- **Sobre el test:** se intentó un test e2e de backend que forzara el plan con índice (`enable_seqscan = off`), pero pasaba igual con y sin el arreglo. Se descartó, porque un test que no falla sin el arreglo da falsa seguridad. El guardián es el test de Playwright existente: con el arreglo es determinista, y si el `orderBy` se quitara, volvería a fallar de forma intermitente.

### Paso 84: Card del presupuesto en el Home

- **Qué pregunta responde:** "¿hay algo del presupuesto que deba mirar hoy?". El Home se mira en segundos, así que la card no repite la página Presupuesto: muestra **sin asignar**, el **% del plan gastado** con el mismo medidor del Paso 82 y **solo las categorías que necesitan atención** (te pasaste → cerca del tope), con un máximo de 3 y un "y N más" si hay más. Las que van bien no aparecen. Si ninguna necesita atención, la card lo dice ("Todas tus categorías van bien"). Al pie, "N de M deudas pagadas este mes" y un link a la página.
- **Mes sin presupuesto:** como cada mes parte de cero, en vez de números vacíos la card invita a armarlo ("Aún no armas el presupuesto de diciembre") con un botón a la página. Se considera "sin presupuesto" cuando ninguna categoría tiene un monto para ese mes.
- **Ubicación:** dentro del bloque del mes, justo debajo de la card de gasto del mes. Las dos hablan del mismo período y se complementan: una compara contra lo que **entró**, la otra contra lo que se **planificó**.
- **Estructura:** `HomeBudgetCardComponent` (`budget/components/`) es solo de presentación: recibe el plan y el nombre del mes por `@Input`. El plan lo pide `HomeComponent` dentro de `loadDashboardData`, junto con el resto de sus datos, con el mismo `BudgetService.getPlan` de la página (sin endpoints nuevos). Así la card se refresca sola al agregar una transacción desde el Home. El plan se vacía solo al cambiar de wallet o de mes, para no mostrar el de otro período. Al recargar el mismo mes se mantiene hasta que llega el nuevo, y la card no parpadea. Si la llamada falla, la card no aparece y el resto del Home sigue funcionando.
- **Coherencia de textos:** la página pasó de "Te pasaste $X" a "Te pasaste por $X", igual que la card.
- **Tests (2, escritos antes; ambos fallaron porque la card no existía):** mes sin presupuesto → invitación y botón a la página; con tres presupuestos (te pasaste / cerca / va bien) → sin asignar correcto, solo las dos que necesitan atención y en ese orden, la que va bien no aparece, deudas pagadas y link. Al agregar la card, el test del Paso 82 que buscaba el link "Presupuesto" encontró dos (el menú y "Armar presupuesto"), porque Playwright compara por contenido y sin distinguir mayúsculas. Se dejó con `exact: true`.

### Paso 85: El monto quedaba cortado en mobile con descripciones largas

- **Bug:** en la lista de transacciones, en el celular, una descripción larga empujaba el monto (y el menú de acciones) fuera de la tarjeta, y el monto quedaba cortado a la derecha.
- **Causa:** `.transaction-info` crece con `flex-grow: 1`, pero un hijo de un contenedor flex tiene por defecto `min-width: auto`, es decir, **no se achica por debajo del ancho de su contenido**. Con un texto largo, la columna de información reclamaba todo su ancho y el resto se salía de la tarjeta.
- **Fix (solo CSS, `transaction-list.component.scss`):** `min-width: 0` en `.transaction-info` para que pueda achicarse; la descripción va en una sola línea y se corta con "…" (`text-overflow: ellipsis`); el monto no se parte en dos líneas (`white-space: nowrap`) y el bloque de monto + acciones no se encoge (`flex-shrink: 0`). Es decir, cuando falta espacio, lo que cede es la descripción y nunca la plata. La descripción completa se sigue viendo al abrir la transacción para editarla.
- **Verificado** a 375 px de ancho con descripciones largas y montos de 7 cifras: el monto y el menú se ven completos.

### Paso 86: El nombre largo de una categoría empujaba el botón en la página Presupuesto

- **Bug:** en la página Presupuesto, en el celular, una categoría con un nombre largo empujaba el chip "solo este mes" y el botón de editar fuera de la tarjeta.
- **Causa:** la misma del Paso 85. `.line-head` es una fila flex, y `.line-name`, como cualquier hijo flex, tiene `min-width: auto`, así que no se achica por debajo del ancho de su texto.
- **Fix (solo CSS, `budget.component.scss`):** `.line-name` lleva `min-width: 0`, va en una sola línea y se corta con "…". El resto de los hijos de `.line-head` (chip y botón) no se encogen (`flex-shrink: 0`). Igual que en la lista de transacciones, cuando falta espacio cede el texto y nunca las acciones.
- **Regla que queda:** todo texto variable (nombres, descripciones) dentro de una fila flex junto a montos o botones lleva `min-width: 0` y su corte con "…". Se revisaron las demás filas flex de la app (Deudas, Metas de ahorro, compromisos del Presupuesto, card del Home) y ya cumplían la regla.

### Paso 87: Editar el día de vencimiento de una deuda dejaba Guardar deshabilitado

- **Bug:** al editar una deuda en cuotas, si se borraba el día de vencimiento para escribir otro, el botón Guardar no se volvía a habilitar. En el celular, sin las flechitas del campo numérico, borrar y reescribir era la única forma de cambiar el día, así que el cambio era imposible.
- **Causa:** `onDueDayChange` pone `nextDueDate` en `null` cuando el día queda inválido (vacío). Al escribir el día nuevo, en modo edición sacaba el año y el mes **del propio control**, que ya era `null`: el `split` fallaba, la fecha quedaba vacía y el formulario seguía inválido (`nextDueDate` es requerido).
- **Fix (`debt-form-dialog.component.ts`):** en modo edición el año y el mes salen de la deuda guardada (`data.debt.nextDueDateAtStart`), que no cambia mientras se edita. Cambiar el día mantiene el mes de la cuota registrada, como antes.
- **Test (`e2e/debts.spec.ts`):** edita el hipotecario borrando el 1 y escribiendo el 5 tecla por tecla (`clear` + `pressSequentially`, como una persona; un `fill` directo saltaría el estado vacío) y espera Guardar habilitado y "Vence el 5 dic 2026" con la cuota 42 intacta.

### Paso 88: Tarjeta de deuda que se lee sin hacer cuentas, y el día de vencimiento se elige de una lista

- **Problema de lectura:** el título de la tarjeta decía "Cuota 22 de 24" (la **próxima** cuota a pagar, como el "dividendo a pagar" del banco) y el pie "Te quedan 3 cuotas". Cuadra (22, 23 y 24), pero leído suelto "Cuota 22" suena a "voy en la 22", y el caso de una sola cuota quedaba "Cuota 1 de 1 · Te quedan 1 cuota".
- **Cambio:** el título dice lo que **ya se pagó** ("21 de 24 pagadas"), que es lo mismo que muestra la barra de progreso, y el número de la próxima cuota va pegado a su fecha: "Próxima: cuota 22 · vence el 1 ene 2027". El pie ("Te quedan 3 cuotas") no cambia. Solo cambia la plantilla de la tarjeta: `computeInstallmentProgress` ya entregaba `paidInstallments` y `nextInstallmentNumber`. Los textos del formulario de transacción ("Cuota 22 de 24 · se suma a tu deuda…") y de los compromisos del Presupuesto no cambian, porque ahí sí se habla de la cuota que se está pagando.
- **Día de vencimiento como `mat-select` del 1 al 31** en vez de un campo numérico. Tipear el día permitía estados inválidos (vacío, "0", "454"), que fueron la puerta del bug del Paso 87, y en el celular el campo numérico no muestra flechitas. Con una lista siempre hay un día válido elegido, y se ve igual que el resto de los selectores de la app. *Descartado:* un mini calendario. Un calendario hace elegir una fecha concreta (con día de la semana), cuando lo que se pide es un día del mes que se repite, y ocuparía media pantalla de un diálogo que en el celular ya hace scroll. Las dos fechas sugeridas al crear ("1 dic / 1 ene") y el resumen en vivo no cambian. El arreglo del Paso 87 se mantiene, porque el mes al editar debe salir de la deuda guardada y no del control.
- **Tests (`e2e/debts.spec.ts`):** los textos esperados de la tarjeta pasan a "41 de 300 pagadas" y "Próxima: cuota 42 · vence el 1 dic 2026" (y 42 pagadas / cuota 43 después de registrar un pago). El día se elige con un helper `pickDueDay` que busca la opción con `exact: true`, porque "1" calzaría con "10"–"19". El test del Paso 87 ahora edita el día eligiendo el 5 de la lista.

### Paso 89: Las deudas en cuotas también muestran la plata

- **Problema:** una deuda en cuotas (ej. un préstamo familiar de 14 cuotas de $150.000) mostraba solo cuotas: "7 de 14 pagadas", "Te quedan 7 cuotas". Nunca decía cuánto se había pagado en plata ni cuánto faltaba, que es lo primero que se pregunta de un préstamo. Las deudas de monto libre sí lo mostraban.
- **Cambio:** bajo la barra, una línea **"Pagado $1.050.000 de $2.100.000 · Quedan $1.050.000"** para las deudas en pesos. Es exacto, porque cada cuota vale lo mismo: cuotas × valor.
- **En UF solo se muestra lo que falta: "Quedan ≈ $90.333.502 (UF de hoy)".** Lo ya pagado se pagó con la UF de cada mes, así que convertirlo con la de hoy daría un número que no corresponde a lo que salió del bolsillo. Lo que falta sí se puede estimar con la UF de hoy (`remainingAmountClp`, que ya entregaba `computeInstallmentProgress`), y lleva "≈" porque cambia con la UF. Si no hay UF disponible, la línea no aparece en vez de inventar un monto.
- **Dónde vive:** `installmentAmounts()` en `DebtsComponent`. Es una multiplicación de presentación sobre datos que ya calcula el backend (`paidInstallments`, `remainingInstallments`, `installmentValueClp`), sin lógica nueva de plata, así que no amerita una función pura en el backend. La línea usa el color del texto y no el gris del pie, porque responde "¿cuánto me falta?".
- **Tests (`e2e/debts.spec.ts`):** préstamo de 14 × $150.000 con 7 pagadas → "Pagado $1.050.000 de $2.100.000" y "Quedan $1.050.000"; el hipotecario en UF muestra "Quedan ≈ $90.333.502" y ningún "Pagado $". Se rompió la plantilla a propósito y el test falló.

### Paso 90: Al crear una deuda, anotar como gasto la cuota que ya se pagó

- **Problema:** una cuota pagada antes de crear la deuda en la app va en "Cuotas ya pagadas", pero no aparece en Transacciones ni en los gastos del mes. Y si después se registraba como gasto en la subcategoría de la deuda, se contaba **dos veces** (Paso 77: todo gasto en esa subcategoría desde la creación de la deuda es un pago). Era el caso más común: se paga la cuota y ese mismo día se registra la deuda.
- **Cambio:** al crear una deuda con algo ya pagado, el formulario ofrece **"Ya pagué la última cuota: anotarla como gasto de hoy"** (en monto libre, "Anotar mi último pago como gasto de hoy") con el **monto pagado**, que en pesos se propone con el valor de la cuota y en UF se deja vacío porque no se sabe. Se crea la deuda y, en el mismo paso, el gasto en su subcategoría ("Cuota 1 de 48 · CAE" / "Pago · Préstamo tío").
- **Contrato (`POST /debts`):** dos campos opcionales, `initialPaymentAmount` (positivo) e `initialPaymentDate` (obligatorio si viene el monto). Ese pago está **dentro** de lo ya pagado, no se suma aparte. Por eso se exige al menos una cuota pagada (en cuotas) o que no supere `initialPaidAmount` (en monto libre), y si no, se responde 400 sin crear nada. Sin esos campos, todo funciona como antes.
- **Cómo no se cuenta dos veces:** en la misma transacción de Prisma, el gasto se crea con `createdAt` **1 ms antes** que la deuda, y ambas horas se fijan explícitamente en el servicio, no con `@default(now())`. `paymentsOf` (`createdAt >= debt.createdAt`) lo deja fuera sin tocar la regla del Paso 77. *Descartado:* marcar el gasto con un flag ("es el pago inicial") o vincularlo a la deuda. Agregaría una columna y una excepción a la regla "un pago es un gasto en la subcategoría", que hoy es la única fuente de verdad, cuando el orden de creación ya expresa exactamente lo que significa: un pago anterior a que la deuda existiera en la app.
- **Fecha:** el gasto se anota con la fecha de hoy, que es el caso que motivó el cambio. Si se pagó otro día, se corrige la fecha en Transacciones; mover un gasto de fecha no cambia su `createdAt`, así que sigue sin contarse.
- **Formulario:** la casilla solo aparece al crear y si hay algo pagado. El monto se valida a nivel del formulario y solo cuando la casilla está visible y marcada, para que bajar las cuotas pagadas a 0 después de marcarla no deje Guardar bloqueado por un campo oculto.
- **Tests escritos antes** (`test/debts.e2e-spec.ts`, 8): en cuotas crea el gasto y la deuda sigue en 1 de 48; el pago siguiente sí suma la cuota 2; en monto libre lo pagado sigue siendo lo informado; sin el campo no se crea gasto; 400 sin fecha, con monto 0, en cuotas sin cuotas pagadas y con un pago mayor que lo ya pagado (sin crear la deuda). La primera corrida falló en 6 de los 8 (los otros 2 son de control). Se cambió el `-1 ms` por `+1 ms` y fallaron 3 (1 → 2 cuotas). **Playwright:** crear el CAE marcando la casilla → la tarjeta muestra "1 de 48 pagadas" y Transacciones muestra "Cuota 1 de 48 · CAE".
- **Despliegue:** no hay migración. El orden entre backend y frontend no importa: un backend anterior ignora los campos nuevos (el `ValidationPipe` los descarta) y solo no se crea el gasto.

### Paso 91: Los botones de eliminar se bloquean mientras esperan la respuesta

- **Bug:** al eliminar una deuda, el botón seguía activo mientras el backend respondía, lo que en producción toma varios segundos. Se podía volver a hacer clic y confirmar, la segunda petición fallaba porque la deuda ya no existía y aparecía un error. Es el mismo problema del doble clic del Paso 73, que se había arreglado en los formularios pero no en los botones de eliminar. Pasaba igual en los **seis**: deudas, transacciones, wallets, categorías, subcategorías y metas de ahorro.
- **Fix — `PendingIds` (`shared/utils/pending-ids.ts`):** un `Set` de los ids con una petición en curso. `track(id, peticion$)` marca el id y lo libera con `finalize`, tanto si la petición sale bien como si falla, para que un error no deje el botón bloqueado para siempre. Cada componente tiene un `deleting = new PendingIds()`, el botón usa `[disabled]="deleting.has(id)"` y el método parte con una guarda `if (deleting.has(id)) return`, que cubre también el caso en que el clic llega antes de que se vuelva a pintar el botón.
- **Por fila y no un `isDeleting` booleano por página:** se bloquea solo el botón del elemento que se está borrando. El resto de la lista sigue usable, y no hay que decidir qué pasa si se borran dos elementos distintos a la vez. *Descartado:* una directiva genérica de "botón ocupado". El estado depende de la petición y no del clic: se marca recién después de confirmar en el diálogo, que es donde ocurría el doble envío.
- **Test (`e2e/debts.spec.ts`):** con el `DELETE /debts/:id` demorado 2 s (`slowDown`), después de confirmar el botón queda deshabilitado, la tarjeta desaparece y hubo **una** sola petición. Se quitó el `[disabled]` y el test falló. Un solo test, en deudas: las otras cinco pantallas usan la misma pieza de la misma forma.

### Paso 92: Añadir con IA — una frase se convierte en un borrador de transacción (backend)

- **Qué resuelve:** anotar un gasto obliga a abrir el formulario, elegir categoría y subcategoría, escribir el monto y la fecha. Con este paso, una frase como *"gasté 15 lucas en el súper ayer"* se convierte en un **borrador** (`EXPENSE`, $15.000, ayer, Comida → Supermercado) que el usuario revisa en el formulario de siempre antes de guardar. Es la primera integración con un modelo de lenguaje (Claude, de Anthropic).
- **Una llamada y no un agente.** La tarea es extraer datos de un texto corto con las opciones a la vista, y para eso basta una sola llamada al modelo con una respuesta de forma fija. Un agente (un modelo que decide qué herramientas usar, en varios pasos) se justifica cuando la tarea no se puede describir de antemano, como responder "¿cuánto gastamos en comida este mes?", y queda para un paso posterior.
- **El endpoint propone, no guarda — `POST /ai/transaction-draft`** (`{ walletId, text }` → `{ type, amount, date, subcategoryId, description }`). Guardar sigue siendo el `POST /transactions` de siempre, después de que el usuario revisa. Un modelo puede equivocarse de categoría o de monto, y en un registro de plata la última palabra la tiene la persona.
- **Estructura del módulo `ai/`, una pieza por responsabilidad:**
  - `transaction-draft.ts` — **funciones puras, sin red**: el esquema de la respuesta (`RawDraftSchema`, con Zod), las instrucciones del modelo (`buildSystemPrompt`) y la limpieza del resultado (`sanitizeDraft`).
  - `transaction-extractor.ts` — `TransactionExtractor`, **la única clase que habla con Claude**. Aislarla permite reemplazarla en los tests, igual que `UfService` con la UF (Paso 77).
  - `ai.service.ts` — orquesta: verifica la membresía con `PermissionsService` **antes** de leer nada, lee las subcategorías de la wallet con Prisma, calcula "hoy" en Chile, llama al extractor y limpia el resultado.
  - `ai.controller.ts` + `dto/transaction-draft.dto.ts` — la ruta, con sesión obligatoria y el texto validado sin los espacios de los bordes (1 a 300 caracteres).
- **Salidas estructuradas (`messages.parse` + `zodOutputFormat`).** En vez de pedirle al modelo "responde en JSON" y parsear texto libre, el esquema de Zod se envía a la API, que **restringe** la respuesta a esa forma. El SDK la valida y la entrega tipada en `parsed_output`. Los `.describe()` de cada campo viajan en el esquema y funcionan como instrucciones campo por campo: "null si la frase no dice el monto", "nunca inventes un id".
- **Qué sabe el modelo (`buildSystemPrompt`):** tres cosas que no puede saber solo. La **fecha de hoy** en Chile, para resolver "ayer" o "el lunes". El **español chileno de la plata** ("lucas" son miles, "palos" son millones). Y la **lista de subcategorías de esa wallet**, con su id, de la que debe elegir una o devolver null. Solo se envían las subcategorías de la wallet pedida: lo que va en el prompt es lo único que el modelo ve, y una lista mezclada podría mostrarle a alguien nombres de categorías ajenas.
- **No se confía en el modelo — `sanitizeDraft`:** un `subcategoryId` que no está en la lista de la wallet (inventado o ajeno) se descarta; un monto cero, negativo o no numérico queda vacío; los decimales se redondean a pesos; una fecha inválida, futura o en otro formato pasa a ser hoy; la descripción se recorta a 100 caracteres y, si viene vacía, toma el nombre de la subcategoría. Es el mismo criterio que con la entrada de un usuario: validar todo lo que llega.
- **Modelo y parámetros (`TransactionExtractor`):** **Claude Haiku 5.5** (`claude-haiku-5-5`), el modelo pequeño de Anthropic, porque la tarea es simple y acotada y cuesta una fracción de los modelos grandes (del orden de 0,0005 US$ por frase). `effort: 'low'`: el modelo razona antes de responder, y extraer datos de una frase no necesita razonar mucho, lo que lo hace más rápido y barato. Timeout de 15 s y un solo reintento, porque el usuario está esperando con el formulario abierto. Se revisa `stop_reason`: una negativa del modelo (`refusal`) o una respuesta cortada (`max_tokens`) no producen un borrador, aunque la petición haya respondido.
- **Si el asistente falla, la app sigue funcionando:** cualquier error del modelo (sin API key, sin red, límite de uso, negativa o un error inesperado) se responde con **503** y "El asistente no está disponible en este momento. Puedes anotarla a mano." El cliente de Anthropic se crea en la primera petición y no al arrancar: sin `ANTHROPIC_API_KEY`, el backend arranca igual y solo esta función queda no disponible.
- **La API key** vive solo en el backend (`ANTHROPIC_API_KEY` en `.env`, que git ignora, y en las variables de entorno de Render). El frontend nunca habla directo con Anthropic: una key en el navegador la puede leer cualquiera.
- **Dependencias:** `@anthropic-ai/sdk` (el cliente oficial) y `zod` (los esquemas). Se verificó que ambas cargan con `require` antes de usarlas, porque el backend es CommonJS.
- **Tests escritos antes (todos fallaron primero):**
  - `transaction-draft.spec.ts` (23 unitarios): un borrador correcto pasa tal cual; subcategoría ajena → null; montos 0, negativos, NaN, infinitos → null; decimales redondeados; fechas vacías, en texto, en formato chileno, inexistentes ("2026-02-30") o futuras → hoy; descripción recortada o completada con la subcategoría; y que el prompt incluya la fecha, cada subcategoría con su id y la explicación de las "lucas".
  - `test/ai.e2e-spec.ts` (11): con un **Claude falso** que el test controla y que guarda lo que recibió, se prueba lo que rodea al modelo. Devuelve el borrador; envía la frase, la fecha y **solo** las subcategorías de esa wallet (no las de otro usuario); descarta una subcategoría ajena; **no crea ninguna transacción**; responde 503 si el asistente falla (también con un error inesperado, no 500); valida el texto y el `walletId` con 400 **sin llamar al modelo**; y exige sesión. Ningún test llama a la API real: no cuestan plata y no dependen de internet.
  - **Tabla de intrusos** (`authorization.e2e-spec.ts`): un usuario ajeno no puede pedir un borrador sobre otra wallet (403), porque vería los nombres de sus categorías.
  - `createTestApp()` reemplaza el extractor por un Claude falso **por defecto** en toda la suite e2e, igual que la UF.
- **Probado contra la API real** con una llamada: "gasté 15 lucas en el súper ayer" (hoy = 2026-12-08) → `EXPENSE`, 15000, 2026-12-07, Supermercado, en menos de 2 segundos.

### Paso 93: Añadir con IA — el botón en el Home y en Transacciones (frontend)

- **Dónde está y por qué:** un botón **"✨ Añadir con IA"** al lado de **"Añadir transacción"**, en el **Home** (la primera pantalla, donde se anotan los gastos del día) y en **Transacciones**. En escritorio es un botón con contorno dorado (secundario) junto al botón relleno (principal). En celular, en el Home, son dos botones redondos en el encabezado (✨ más chico, al lado del +), y en Transacciones van flotando abajo a la derecha (✨ encima del +). *Descartado:* una caja de texto siempre visible sobre la lista de Transacciones, que fue la primera versión. Ocupaba espacio en cada visita y no estaba en el Home, que es donde se anota con prisa. Un botón al lado del de siempre deja claro que hay dos formas de añadir, sin cambiar la pantalla.
- **El flujo (`AiTransactionFlowService`, `ai/services/`):** el botón abre el diálogo **"Añadir con IA"**, que tiene una línea que explica qué escribir ("Escríbelo como se lo contarías a alguien…"), la caja con el foco ya puesto y **ejemplos que se pueden tocar** ("gasté 15 lucas en el súper ayer", "bencina 40 lucas", "me pagaron el sueldo, 1.200.000"). Con Enter o **Completar**, el botón muestra un spinner y "Pensando…" y queda deshabilitado. Cuando llega el borrador, el diálogo se cierra y se abre el **formulario de transacción de siempre, ya completado** (tipo, monto, fecha, descripción, categoría y subcategoría), con el aviso **"Completado con IA: revisa antes de guardar"**. El flujo vive en un servicio para que el Home y Transacciones se comporten exactamente igual. Cada pantalla solo llama a `start(walletId)` y recarga sus datos si se guardó algo.
- **Cada vez que se abre, la caja parte vacía.** Cancelar el formulario descarta el intento, igual que cancelar una transacción a mano. *Descartado:* recordar la frase de un intento cancelado para corregirla, que fue la primera versión. Al volver a abrir aparecía texto viejo, cuando lo esperable es empezar de cero. Si el asistente falla, el diálogo sigue abierto con la frase y el mensaje del backend ("El asistente no está disponible…") aparece en el toast, para reintentar sin volver a escribir.
- **El modelo elige la categoría aunque ninguna subcategoría calce (backend).** En la primera versión el modelo solo podía elegir una subcategoría: "pasajes de bus" en una wallet con Transporte → Bencina / Mantenimiento auto / Ticket estacionamiento, pero sin "Pasajes", quedaba sin nada. Ahora:
  - El modelo recibe **todas las categorías** de la wallet (`CategoryChoice`, incluidas las que no tienen subcategorías), cada una con sus subcategorías agrupadas debajo, y devuelve también un `categoryId`. El prompt le pide razonar por el significado y no por palabras exactas ("pasajes de bus" o "uber" son Transporte).
  - El borrador lleva `categoryId` y `subcategoryId`. El formulario elige primero la categoría y después carga sus subcategorías, así que necesita ambas. Con solo la categoría, el formulario la deja elegida y la subcategoría queda para el usuario.
  - `sanitizeDraft`: si la subcategoría es de la wallet, manda **su** categoría, aunque el modelo haya dicho otra. Si no, se acepta la categoría solo si es de esta wallet.
  - `AiService` lee las categorías con sus subcategorías en una sola consulta (`category.findMany` con `subcategories`).
  - Probado contra la API real: "pasajes de bus 10 lucas" → Transporte, sin subcategoría, $10.000. "pagué 3 lucas por estacionar en el mall" → Transporte → Ticket estacionamiento, aunque la frase no dice "ticket".
- **El modelo sabe quién escribe (backend).** En una wallet compartida hay subcategorías con nombres de personas ("Sueldo Marco", "Sueldo Camila"). Sin saber quién escribe, "me pagaron 2 millones 500 mil" caía en "Extras", la opción neutra. El prompt ahora incluye el nombre del usuario de la sesión, con la instrucción de que, si la frase está en primera persona ("me pagaron", "gasté", "mi sueldo") y hay subcategorías con nombres de personas, elija la de quien escribe. El nombre sale de la sesión (`@CurrentUser('name')`: `JwtStrategy` ya carga el usuario completo), sin otra consulta. Si el usuario no tiene nombre, la instrucción no se agrega. Con esto, el nombre del usuario también se envía a Anthropic, junto a la frase y los nombres de las categorías. Probado contra la API real: la misma frase va a "Sueldo Marco" si la escribe Marco y a "Sueldo Camila" si la escribe Camila.
- **Estructura (frontend, carpeta `ai/`):**
  - `services/ai.service.ts` — `transactionDraft(walletId, text)`. Solo habla con nuestro backend (`environment.apiUrl`): la API key de Anthropic nunca llega al navegador.
  - `components/ai-quick-add/` — la caja con su botón. Recibe `walletId` y **emite** el borrador. No sabe de diálogos ni de formularios.
  - `components/ai-draft-dialog/` — el diálogo: explicación, caja y ejemplos. Se cierra devolviendo el borrador.
  - `services/ai-transaction-flow.service.ts` — encadena diálogo → formulario.
  - `TransactionFormComponent` — el `preset` del Paso 78 ("Registrar pago": categoría, subcategoría y monto) se generaliza a `TransactionPreset`, con todos los campos opcionales, más tipo, fecha, descripción y `fromAi`, que muestra el aviso. "Registrar pago" sigue igual.
- **`[formGroup]` en el `<form>` de la caja, aunque tenga un solo campo:** `(ngSubmit)` es un evento de la directiva de formulario de Angular. Sin `[formGroup]`, Enter dispara el submit **nativo** del navegador, que recarga la página y borra lo escrito. Así apareció en el primer test de Playwright.
- **La etiqueta de la caja es una pregunta, "¿Qué gastaste o recibiste?",** y no repite "Añadir con IA". Explica qué escribir, y el botón y el campo no comparten nombre accesible, lo que confundiría a un lector de pantalla y a los selectores de los tests.
- **Costo en el bundle inicial:** el Home se carga apenas se entra a la app y ahora trae el diálogo de IA. El bundle inicial pasó de 604 a 615 kB, sobre el presupuesto de advertencia de 600 kB, que ya se superaba antes. Si molesta, el diálogo se puede cargar de forma diferida con `import()` dentro del servicio del flujo.
- **Claude falso en el stack de Playwright — `FakeTransactionExtractor`:** los tests de navegador levantan el backend real y no deben gastar créditos ni depender de internet. Con `AI_FAKE_EXTRACTOR=1` (solo en `playwright.config.ts`), `AiModule` usa un extractor con reglas fijas: el primer número es el monto ("lucas", "k" o "mil" lo multiplican por mil), la subcategoría es la primera cuyo nombre aparece en la frase (si ninguna, la categoría cuyo nombre aparezca), y "ayer" resta un día. Es el mismo mecanismo que `UF_FIXED_VALUE` (Paso 78). En producción la variable no existe y se usa el extractor real.
- **Tests:**
  - Backend (escritos antes; fallaron con error de tipos y 3 e2e en rojo):
    - Unitarios: categoría sola → se mantiene y la subcategoría queda en null; categoría ajena → null; una subcategoría válida impone su categoría; subcategoría ajena con categoría válida → queda la categoría; el prompt agrupa las subcategorías bajo su categoría e incluye las categorías vacías.
    - Unitarios del nombre: con nombre, el prompt lo incluye junto a la instrucción de primera persona; sin nombre, no la agrega.
    - e2e: el modelo recibe todas las categorías de la wallet (también una sin subcategorías) y ninguna de otro usuario, además del nombre de quien escribe; si propone solo una categoría, la respuesta la trae con la subcategoría en null.
  - Playwright (`e2e/ai.spec.ts`, 3):
    - Desde el Home, con el endpoint demorado 1 s: el foco queda en la caja; un segundo Enter mientras piensa no envía otra petición; se abre el formulario con el aviso, $15.000, "Supermercado" y Comida → Supermercado; se guarda; y la próxima vez la caja parte vacía.
    - Un ejemplo tocado llena la caja. "Pasajes de bus en transporte, 10 lucas", con Transporte sin "Pasajes", abre el formulario con Transporte elegido, la subcategoría vacía y $10.000. Al cancelar y volver a abrir, la caja está vacía (falló mientras el flujo recordaba la frase).
    - Desde Transacciones, con un 503: se muestra el mensaje, no se abre el formulario y la frase sigue en el diálogo.
  - Revisión visual en escritorio (1280 px) y celular (375 px) del Home y del diálogo.

### Paso 94: La tarjeta del mes responde "¿cuánto me queda?" — un número protagonista, la carita, una barra y las calugas

- **Problema:** la tarjeta de la carita decía "$1.437.559 gastados de $2.312.000 en Diciembre", pero **no decía cuánto quedaba**, que es la pregunta que se hace al abrir la app. Ese número estaba más abajo, en "Resumen", con el nombre "Balance" y detrás de un toggle "Del mes / Histórico". Una primera versión puso Ingresos, Gastos y "Te quedan" en una fila de texto junto a la carita: la información era correcta, pero se leía como una tabla, sin jerarquía ni nada que llamara la atención.
- **Referencia — cómo lo resuelven las apps de finanzas personales:** un solo número protagonista que responde cuánto se puede gastar (*safe to spend*), visible apenas se abre la app; ese número repartido por día hasta el próximo ingreso; y barras de progreso para ver a mitad de mes dónde se va. La tarjeta adopta esas tres ideas con los datos que FinTrack ya tiene.
- **Diseño:**
  - **"Te quedan $X" grande** (2,6 rem, peso 800) arriba a la izquierda, en el color del estado del mes (verde, ámbar, naranjo o rojo). Es lo primero que se ve.
  - **La carita**, compacta, a la derecha, como sello de estado (anillo, % y etiqueta). Se mantiene porque es la identidad del Home, pero ya no ocupa media tarjeta.
  - **"Puedes gastar ~$X al día hasta fin de mes":** lo que queda dividido por los días que faltan, contando hoy.
  - **Una barra** de lo gastado sobre lo ingresado ("39% de tus ingresos"). Es la misma información que el anillo, pero en horizontal se lee junto a los números.
  - **Calugas de Ingresos y Gastos** con el ícono de color del Histórico. Son **links a Transacciones** (que muestra el mismo mes): el número sirve para entrar a ver el detalle, no solo de decoración.
  - **El mensaje** al final ("Vas tranquilo, todavía te queda bastante margen este mes.").
  - Un degradado suave del color del estado arriba de la tarjeta, sin teñirla entera.
- **Variantes:** en un **mes pasado** dice **"Te quedó"** y no muestra el diario (ya no hay días por delante). Si los gastos superan los ingresos dice **"Te pasaste por $X"** en rojo, con el monto en positivo (un "-$200.000" obliga a interpretar el signo), y tampoco muestra el diario.
- **El diario como función pura (`shared/utils/daily-allowance.ts`):** `periodTense(period, today)` dice si el mes mostrado ya pasó, es el actual o está por venir. `dailyAllowance(left, period, today)` devuelve null fuera del mes actual o si no queda nada, y si no, lo que queda ÷ los días restantes **redondeado hacia abajo**: un "puedes gastar" nunca debe pasarse, ni por un peso. Ejemplo: el 12 de noviembre quedan 19 días, así que $500.000 → $26.315.
- **Componente propio — `HomeMonthCardComponent` (`dashboard/components/home-month-card/`):** recibe el resumen del mes y el período, y calcula la carita, lo que queda, la etiqueta y el diario. Al agregar el diseño dentro del Home, el CSS del componente superó el **límite duro de 8 kB** que el build de producción tiene por componente, y el build falló. *Descartado:* subir el límite. La alarma era útil, porque el Home estaba juntando demasiado. Se siguió el mismo camino que la card del presupuesto (Paso 84): un componente de presentación con sus propios estilos. Con eso, el CSS del Home también quedó bajo la advertencia de 6 kB que venía de antes. La lógica de la carita (`buildSpendingMood` y sus colores) se movió del Home al componente nuevo.
- **"Resumen" pasa a ser "Histórico":** su vista "Del mes" repetía lo que ahora muestra la tarjeta, así que se quitó el toggle. La sección queda solo con el total desde que se empezó a usar la cartera (Ingresos, Gastos y Balance), junto al aviso de inversión. Se eliminaron `summaryView`, `summaryCaption`, `activeSummary`, `spendingMood`, `monthlyBalance` y sus estilos. El histórico se lee con `historicSummary`.
- **Nuevo orden del Home:** tarjeta del mes → **Últimos movimientos** → Presupuesto → Histórico → Ahorro. Después de "¿cuánto me queda?", lo que más se mira es "¿qué se anotó?" (y confirmar que lo recién guardado quedó bien), así que los movimientos suben antes del presupuesto. Antes compartían una fila de dos columnas con Ahorro, más abajo. Ahora "Ahorro" va solo, al final, porque es un saldo que cambia poco y no se mira todos los días. Se eliminaron los estilos `home-split` de esa fila.
- **Celular:** el número grande baja a 2,1 rem y la carita a 60 px. En las calugas, el ícono va **arriba** del texto: al lado, los montos de 7 dígitos se cortaban ("$2.500.…"). Así cabe el peor caso probado, montos de 8 dígitos en 360 px.
- **Tests (`e2e/home.spec.ts`, 4, con el reloj fijo; escritos antes y fallaron):**
  - Con $2.000.000 de ingresos y $1.500.000 de gastos el 12 de noviembre: "Te quedan" muestra $500.000, el 75%, "Puedes gastar ~$26.315 al día", la barra con `aria-valuenow` 75, y las calugas con los montos. La caluga de Gastos lleva a Transacciones.
  - La sección se llama "Histórico" y no existe el toggle "Del mes". "Últimos movimientos" aparece debajo de la tarjeta del mes y antes del presupuesto (comparando posiciones en pantalla; falló antes de mover la sección).
  - Gastos mayores que ingresos: "Te pasaste por $200.000", sin diario.
  - Un mes pasado: "Te quedó $500.000", sin diario.
- **Revisión visual** en escritorio (1280 px) y celular (375 y 360 px): vas tranquilo, atención, cuidado y te pasaste.
