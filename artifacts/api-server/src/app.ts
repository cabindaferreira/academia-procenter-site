import path from "node:path";
import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { sessionMiddleware } from "./lib/auth";

const app: Express = express();
app.set("trust proxy", true);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// Só o próprio site (e origens extra configuradas) pode chamar a API com cookies.
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
);
app.use(cors({ credentials: true, origin: (origin, cb) => cb(null, !origin || allowedOrigins.has(origin)) }));
app.use(express.json({
  verify: (req, _res, buffer) => {
    if (req.url?.startsWith("/api/proxypay/webhook")) {
      (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
    }
  },
}));
app.use(express.urlencoded({ extended: true }));
app.use("/api", sessionMiddleware);

app.use("/api", router);

// Self-hosted: serve the built site (SPA) from the same process.
const staticDir = process.env.STATIC_DIR?.trim();
if (staticDir) {
  app.use(express.static(staticDir, { index: false, maxAge: "1h" }));
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(staticDir, "index.html"));
  });
}

export default app;
