# Entrevistame

Prototipo para practicar entrevistas de trabajo por voz con IA. El usuario entra con Google, sube su CV y elige un puesto; la IA prepara la entrevista, hace las preguntas en voz alta, repregunta según las respuestas y al final da feedback.

**Stack:** Next.js 16 · Tailwind · Supabase (login con Google, base de datos, archivos) · modelos propios en una VM con GPU: Ollama (Qwen), Whisper y Piper.

## Arrancar en local

```bash
npm install
cp .env.example .env.local   # y rellena las claves
npm run dev
```

Abre http://localhost:3000. Si no configuras la VM, la app usa Gemini y la voz del navegador (solo Chrome o Edge).

## Configuración

1. **Modelos propios (VM con GPU):**
   - Con Ollama instalado, sube la carpeta `vm/` a `/home/ubuntu` y ejecuta `bash ~/vm/install.sh`; compruébalo con `bash ~/vm/test.sh`.
   - Voz natural (opcional, licencia no comercial): `bash ~/vm/install-voz.sh`. Sin ella se usa Piper. Para acento latino: `bash ~/vm/voces-latinas.sh` (grabaciones de OpenSLR 72, 73 y 75, © Google, CC BY-SA 4.0).
   - Video del entrevistador (opcional): sube `vm/avatares/hombre.mp4` y `mujer.mp4` (personas ficticias o con su permiso, ~10 s con la boca cerrada) y ejecuta `bash ~/vm/install-video.sh`. Sin él se usa solo la voz.
   - Copia el contenido de `~/vm/token.txt` en `API_TOKEN`.
   - Abre el túnel en tu PC y déjalo abierto: `ssh -i tu-clave.pem -N -L 8000:127.0.0.1:8000 ubuntu@IP-DE-LA-VM`
   - *Opcional, para comparar:* `AI_PROVIDER=gemini` con una `GEMINI_API_KEY` de https://aistudio.google.com.
2. **Supabase:** crea un proyecto y copia la URL y la publishable key (Project Settings → API) en `.env.local`.
3. **Base de datos:** en Supabase → SQL Editor, ejecuta [`supabase/schema.sql`](supabase/schema.sql).
4. **Login con Google:**
   - En Google Cloud Console → APIs y servicios → Credenciales, crea un *ID de cliente OAuth* de tipo *Aplicación web*.
   - En *URIs de redirección autorizados* pega la *Callback URL* que muestra Supabase en Authentication → Sign In / Providers → Google.
   - Copia el Client ID y el Client Secret en ese mismo panel de Supabase y activa Google.
   - En Supabase → Authentication → URL Configuration, agrega `http://localhost:3000/**` a las Redirect URLs.

## Estructura

```
app/
  page.tsx                 Landing + "Entrar con Google"
  auth/callback, signout   Login y logout
  (privado)/               Páginas que exigen sesión
    dashboard, perfil, nueva, entrevista/[id], resultado/[id]
  api/turn, feedback       Conversación y evaluación
  api/stt, tts             Voz a texto y texto a voz (VM)
  api/video, avatar        Video del entrevistador (VM)
components/                Componentes de UI
lib/supabase/              Clientes de Supabase (navegador, servidor, proxy)
lib/ai.ts                  Elige el proveedor de IA (lib/vm.ts o lib/gemini.ts)
vm/                        Servidor de modelos que corre en la VM
proxy.ts                   Refresca la sesión y protege rutas
lib/body.ts                Lenguaje corporal (MediaPipe, en el navegador)
supabase/schema.sql        Tablas, seguridad (RLS) y bucket de CVs
```
