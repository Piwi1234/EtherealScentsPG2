import "reflect-metadata";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { HttpExceptionFilter } from "./common/filters/http-exception.filter";
import { UPLOADS_ROOT } from "./common/uploads-root";

async function bootstrap() {
  // Carpetas de imágenes: deben existir antes de que multer/estáticos las usen.
  mkdirSync(join(UPLOADS_ROOT, "products"), { recursive: true });
  mkdirSync(join(UPLOADS_ROOT, "empresas"), { recursive: true });
  mkdirSync(join(UPLOADS_ROOT, "brands"), { recursive: true });
  mkdirSync(join(UPLOADS_ROOT, "combos"), { recursive: true });
  mkdirSync(join(UPLOADS_ROOT, "categories"), { recursive: true });
  mkdirSync(join(UPLOADS_ROOT, "landing"), { recursive: true });
  mkdirSync(join(UPLOADS_ROOT, "carousel"), { recursive: true });
  mkdirSync(join(UPLOADS_ROOT, "carrito-whatsapp"), { recursive: true });
  mkdirSync(join(UPLOADS_ROOT, "redes-sociales"), { recursive: true });

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Detrás de Cloudflare + el proxy de Railway: sin esto, `req.ip` (y por lo tanto el tracker de
  // IP de ThrottlerGuard, ver RealIpThrottlerGuard) resuelve siempre a la IP del proxy en vez de
  // la del visitante real, dejando el límite de login/registro compartido entre todos los usuarios.
  app.set("trust proxy", 1);
  app.useStaticAssets(UPLOADS_ROOT, { prefix: "/uploads" });
  // Express 5 cambió el parser de query por defecto a "simple" (querystring nativo), que no
  // entiende notación de corchetes. La volvemos a "extended" (qs) para poder recibir filtros
  // dinámicos de catálogo como `?attr[<attributeId>]=valor`.
  app.set("query parser", "extended");
  // WEB_ORIGIN admite una lista separada por comas — hace falta más de un origen habilitado
  // mientras el dominio raíz (sin www) siga siendo válido además del canónico (con www).
  const webOrigins = (process.env.WEB_ORIGIN ?? "http://localhost:3100").split(",").map((o) => o.trim());
  app.enableCors({
    origin: webOrigins,
    credentials: true,
    // El navegador guarda la respuesta del preflight (OPTIONS) en vez de repetirla en cada pedido (por defecto solo ~5 s).
    maxAge: 86400,
  });
  app.setGlobalPrefix("api");
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle("Nuevo Proyecto API")
    .setVersion("0.1.0")
    .addBearerAuth()
    .build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, config));

  await app.listen(Number(process.env.PORT ?? 4100));
}

void bootstrap();
