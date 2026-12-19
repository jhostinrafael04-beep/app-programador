# app-programacion

Aplicación independiente de ingeniería de software conectada a **Panalcore** exclusivamente a través de la carpeta interna cifrada **`.panal/`** (`AES-256-GCM`).

## Qué incluye
- **Estudio de código**: diagnóstico estático en tiempo real, optimización en vivo con vista **Diff** y generador de aplicaciones descargables en **`.zip`**.
- **Arquitectura de software**: recomendaciones técnicas, diagramas Mermaid y archivo cifrado en `.panal/mensajes.dat`.
- **Agentes (`.panal/agentes.dat`)**: plantillas listas (Staff Architect, Auditor OWASP, Rendimiento, QA, Tech Writer) sincronizadas con Panalcore.
- **Automatizaciones**: flujos encadenados de ingeniería con exportación Markdown y archivo cifrado.
- **Documentación**: generador de README, contratos API, ADRs y TSDoc.
- **Terminal CLI** (`Ctrl+J`) y **Paleta de comandos** (`Ctrl+K`).

## Cómo se conecta con Panalcore
Ambas aplicaciones comparten la carpeta:
- En Windows (`.exe`): `%APPDATA%\Panalcore\.panal\`
- En desarrollo local: define la variable `PANAL_DATA_DIR` apuntando a la carpeta raíz donde vive `.panal/` de Panalcore.

`app-programacion` respeta en vivo los permisos configurados en **Panalcore → Permisos** (`permisos.dat`), lee/escribe agentes en `agentes.dat`, audita en `historial.dat` y archiva salidas en `mensajes.dat`.

## Ejecutar en local
```bash
npm install --legacy-peer-deps
npm run dev
```
Se abrirá en `http://localhost:3001` (Panalcore usa el puerto `3000`, por lo que pueden ejecutarse al mismo tiempo).

## Compilar el `.exe` en GitHub
Sube el contenido de esta carpeta `app-programacion/` a un repositorio propio de GitHub y el flujo **Actions → Build app-programacion EXE** publicará automáticamente `app-programacion-Setup-1.0.0.exe` y `app-programacion-Portable-1.0.0.exe` en **Releases**.
